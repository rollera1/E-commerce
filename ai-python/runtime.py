"""任务领取、检查点和租约保护。外呼结果未知时禁止自动重放。"""
import os
import time
import uuid
from decimal import Decimal

from providers import ExternalError


def connect():
    import psycopg
    from psycopg.rows import dict_row
    mode = os.environ["EC2_MODE"]
    if mode not in ("test","preview"):
        raise ValueError()
    return psycopg.connect(host="127.0.0.1", port=15433, dbname="ec2_tasks",
        user=f"ec2_{mode}_worker", password=os.environ["EC2_WORKER_PASSWORD"],
        row_factory=dict_row, autocommit=True, connect_timeout=5,
        options="-c statement_timeout=8000 -c lock_timeout=4000")


class Run:
    def __init__(self, db, key):
        from psycopg.types.json import Jsonb
        self.json = Jsonb
        self.db = db
        self.id = uuid.UUID(key)
        self.token = uuid.uuid4()
        self.saved = {}

    def read(self):
        return self.db.execute("SELECT * FROM agent.run WHERE id=%s", (self.id,)).fetchone()

    def check_selection(self, job):
        row = self.db.execute("""SELECT report FROM agent.run
            WHERE id=%s AND kind='selection' AND state='succeeded'""",(job["selectionId"],)).fetchone()
        result = row["report"]["result"] if row else None
        if (not result or not any(item["id"] == job["pid"] for item in result["items"])
                or Decimal(job["maxUsd"]) > Decimal(result["maxUsd"])):
            raise ExternalError("SELECTION_MISMATCH")
        return result.get("minStock", 1)

    def trace(self):
        row = self.read()
        if not row:
            return {"error":"UNKNOWN_RUN"}
        steps = self.db.execute("""SELECT tool_name AS tool,outcome,duration_ms AS ms
            FROM agent.step WHERE run_id=%s ORDER BY sequence_number""",(self.id,)).fetchall()
        return {"result":{"state":row["state"],"attempt":row["attempt"],"steps":steps}}

    def step(self, name, outcome, duration=0):
        self.db.execute("""INSERT INTO agent.step(run_id,sequence_number,tool_name,outcome,duration_ms)
            SELECT %s,COALESCE(MAX(sequence_number),0)+1,%s,%s,%s FROM agent.step WHERE run_id=%s""",
            (self.id,name,outcome,duration,self.id))

    def claim(self, job):
        kind = {"search":"selection","copy":"copy_seo"}[job["action"]]
        with self.db.transaction():
            self.db.execute("""INSERT INTO agent.run(id,kind,request_key,payload) VALUES(%s,%s,%s,%s)
                ON CONFLICT DO NOTHING""", (self.id,kind,str(self.id),self.json(job)))
            row = self.db.execute("SELECT * FROM agent.run WHERE id=%s FOR UPDATE",(self.id,)).fetchone()
            if not row or row["payload"] != job:
                return {"error":"REQUEST_CONFLICT"}
            if row["report"] is not None:
                return row["report"]
            claimed = self.db.execute("""UPDATE agent.run SET state='running',lease_token=%s,
                lease_until=now()+interval '180 seconds',attempt=attempt+1 WHERE id=%s
                AND (state='queued' OR (state='running' AND lease_until<now()))""",(self.token,self.id))
            if not claimed.rowcount:
                return {"error":"IN_PROGRESS"}
            self.saved = row["checkpoint"] or {}
            self.step("claim","running")
            if row["pending_tool"] or row["attempt"] >= 3:
                return self.finish({"error":"CHECK_EXTERNAL" if row["pending_tool"] else "ATTEMPT_LIMIT"})

    def update(self, fields, params):
        changed = self.db.execute("UPDATE agent.run SET "+fields+
            " WHERE id=%s AND state='running' AND lease_token=%s AND lease_until>clock_timestamp()",
            (*params,self.id,self.token))
        if not changed.rowcount:
            raise ExternalError("LEASE_LOST")

    def invoke(self, name, operation):
        if name in self.saved:
            return self.saved[name]
        with self.db.transaction():
            self.update("pending_tool=%s",(name,))
            self.step(name,"started")
        start = time.monotonic()
        value = operation()
        self.saved[name] = value
        with self.db.transaction():
            self.update("pending_tool=NULL,checkpoint=%s",(self.json(self.saved),))
            self.step(name,"saved",round(1000*(time.monotonic()-start)))
        return value

    def finish(self, report):
        state = "failed" if "error" in report else "succeeded"
        with self.db.transaction():
            self.update("state=%s,report=%s,lease_token=NULL,lease_until=NULL",(state,self.json(report)))
            self.step("finish",state)
        return report

    def cancel(self):
        with self.db.transaction():
            row = self.db.execute("""UPDATE agent.run SET state='cancelled',lease_token=NULL,
                lease_until=NULL,report='{"error":"CANCELLED"}'::jsonb
                WHERE id=%s AND state IN ('queued','running') RETURNING id""",(self.id,)).fetchone()
            if row:
                self.step("cancel","cancelled")
            current = self.read()
            return current["report"] if current else {"error":"UNKNOWN_RUN"}


def dispatch(job, settings, execute):
    with connect() as db:
        if job["action"] == "selections":
            rows = db.execute("""SELECT r.id::text AS id, payload->>'keyword' AS keyword,
                payload->'maxUsd' AS "maxUsd", state, attempt, report->>'error' AS error,
                (SELECT COUNT(*) FROM agent.step WHERE run_id=r.id
                    AND tool_name='cj_list_http' AND outcome='requested') AS calls
                FROM agent.run r WHERE kind='selection' AND payload->>'action'='search'
                    AND payload ? 'keyword' AND payload ? 'maxUsd'
                ORDER BY (state='running') DESC, created_at DESC LIMIT 20""").fetchall()
            return {"result":{"items":rows}}
        run = Run(db, job["runId"])
        if job["action"] == "trace":
            return run.trace()
        if job["action"] == "cancel":
            return run.cancel()
        if (report := run.claim(job)) is not None:
            return report
        try:
            if job.get("selectionId") and not job.get("snapshot"):
                job = dict(job, minStock=run.check_selection(job))
            report = {"result":execute(job, settings, run)}
        except ExternalError as exc:
            if str(exc) == "LEASE_LOST":
                return run.read()["report"] or {"error":"IN_PROGRESS"}
            report = {"error":str(exc)}
        except (KeyError, ValueError, TypeError, AttributeError):
            report = {"error":"INVALID_INPUT_OR_OUTPUT"}
        return run.finish(report)

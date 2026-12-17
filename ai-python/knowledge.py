"""只投影已发布商品。人工说明使用独立版本，自动同步不得覆盖。"""
from providers import ExternalError
from runtime import connect


def process(db, job):
    pid = job["id"]
    if job["action"] == "sync":
        db.execute("""INSERT INTO agent.product_knowledge AS k
            (product_id,event_id,version,title,description) VALUES (%s,%s,%s,%s,%s)
            ON CONFLICT (principal,product_id) DO UPDATE SET event_id=excluded.event_id,
            version=excluded.version,title=excluded.title,description=excluded.description
            WHERE k.event_id < excluded.event_id""",
            (pid,job["event"],job["version"],job["title"],job["description"]))
        return {"saved":True}
    if job["action"] == "note":
        params = (job["note"],pid,job["revision"])
        if job["revision"] == 0:
            changed = db.execute("""INSERT INTO agent.manual_knowledge(note,product_id)
                VALUES (%s,%s) ON CONFLICT DO NOTHING""",params[:2])
        else:
            changed = db.execute("""UPDATE agent.manual_knowledge SET note=%s,revision=revision+1
                WHERE product_id=%s AND revision=%s""",params)
        if not changed.rowcount:
            raise ExternalError("NOTE_CONFLICT")
    elif job["action"] != "knowledge":
        raise ValueError()
    return db.execute("""SELECT k.version,k.title,k.description,COALESCE(m.note,'') AS note,
        COALESCE(m.revision,0) AS revision FROM (SELECT %s::bigint AS product_id) p
        LEFT JOIN agent.product_knowledge k USING(product_id)
        LEFT JOIN agent.manual_knowledge m USING(product_id)""",(pid,)).fetchone()


def dispatch(job):
    with connect() as db, db.transaction():
        return process(db,job)

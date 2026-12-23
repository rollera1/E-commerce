"""仅在显式指定测试环境时使用真实 PostgreSQL，外呼全部用本地函数替代。"""
import os
import subprocess
import sys
import unittest
import uuid
from unittest.mock import Mock
from runtime import Run, connect
from providers import ExternalError


@unittest.skipUnless(os.getenv("EC2_MODE")=="test" and os.getenv("EC2_WORKER_PASSWORD"), "需要任务测试库")
class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        self.key = str(uuid.uuid4())
        self.job = dict(action="copy",runId=self.key,pid="synthetic")
        self.first = Run(self.db,self.key)
        self.assertIsNone(self.first.claim(self.job))

    def expire(self):
        self.db.execute("UPDATE agent.run SET lease_until=now()-interval '1 second' WHERE id=%s",(self.key,))

    def test_restart(self):
        tool = Mock(return_value={"tokens":12})
        self.first.invoke("generate",tool)
        with connect() as other:
            second = Run(other,self.key)
            self.assertEqual(second.claim(self.job),{"error":"IN_PROGRESS"})
            self.expire()
            self.assertIsNone(second.claim(self.job))
            with self.assertRaisesRegex(ExternalError,"LEASE_LOST"):
                self.first.finish({"result":{}})
            value = second.invoke("generate",tool)
            result = second.finish({"result":value})
        self.assertEqual(Run(self.db,self.key).claim(self.job),result)
        self.assertEqual(Run(self.db,self.key).claim(dict(self.job,pid="other")),{"error":"REQUEST_CONFLICT"})
        tool.assert_called_once()

    def test_concurrent_resume(self):
        """同一过期任务并发恢复时，只有一个实例能够重新领取。"""
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        self.expire()
        gate = Barrier(2)

        def compete():
            with connect() as db:
                gate.wait(timeout=15)
                return Run(db, self.key).claim(self.job)

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(compete) for _ in range(2)]
            results = [future.result(timeout=30) for future in futures]
        self.assertCountEqual(results, [None, {"error": "IN_PROGRESS"}])
        self.assertEqual(self.first.read()["attempt"], 2)
        self.first.cancel()

    def test_verify_saved_before_generation(self):
        from runtime import dispatch
        verify = Mock(return_value={"variants":[{"warehouse":8}]})
        generate = Mock(return_value={"title":"Desk tray"})
        self.first.invoke("verify",verify)
        self.expire()

        def execute(job, settings, run):
            run.invoke("verify",verify)
            return run.invoke("generate",generate)

        result=dispatch(self.job,{},execute)
        self.assertEqual(result,{"result":{"title":"Desk tray"}})
        self.assertEqual(dispatch(self.job,{},execute),result)
        verify.assert_called_once()
        generate.assert_called_once()

    def test_timeout_is_not_replayed(self):
        from runtime import dispatch
        self.expire()
        tool = Mock(side_effect=ExternalError("TIMEOUT"))
        def execute(job, settings, run):
            return run.invoke("generate",tool)
        for _ in range(2):
            self.assertEqual(dispatch(self.job,{},execute),{"error":"TIMEOUT"})
        self.assertEqual(self.first.read()["state"],"failed")
        tool.assert_called_once()

    def test_unknown_charge(self):
        with self.assertRaises(InterruptedError):
            self.first.invoke("generate",Mock(side_effect=InterruptedError()))
        self.expire()
        self.assertEqual(Run(self.db,self.key).claim(self.job),{"error":"CHECK_EXTERNAL"})

    def test_process_crash(self):
        self.expire()
        program = """
import os,sys
from runtime import Run,connect
key=sys.argv[1]
run=Run(connect(),key)
assert run.claim(dict(action="copy",runId=key,pid="synthetic")) is None
run.invoke("generate",lambda: {"tokens":9})
os._exit(23)
"""
        result = subprocess.run([sys.executable,"-c",program,self.key],timeout=40)
        self.assertEqual(result.returncode,23)
        self.expire()
        resumed = Run(self.db,self.key)
        self.assertIsNone(resumed.claim(self.job))
        value = resumed.invoke("generate",lambda: self.fail("不应再次调用"))
        self.assertEqual(value,{"tokens":9})
        resumed.finish({"result":value})
        count = self.db.execute("""SELECT COUNT(*) AS n FROM agent.step
            WHERE run_id=%s AND tool_name='generate' AND outcome='saved'""",(self.key,)).fetchone()
        self.assertEqual(count["n"],1)

    def test_cancel(self):
        with connect() as other:
            self.assertEqual(Run(other,self.key).cancel(),{"error":"CANCELLED"})
        tool = Mock()
        with self.assertRaisesRegex(ExternalError,"LEASE_LOST"):
            self.first.invoke("generate",tool)
        tool.assert_not_called()
        self.assertEqual(self.first.read()["state"],"cancelled")

    def test_history(self):
        from runtime import dispatch
        key = str(uuid.uuid4())
        record = Run(self.db, key)
        record.claim(dict(action="search", runId=key, keyword="desk tray", maxUsd=12))
        record.step("cj_list_http", "requested")
        record.finish({"result":{"items":[]}})
        execute = Mock()
        rows = dispatch({"action":"selections"}, {}, execute)["result"]["items"]
        self.assertLessEqual(len(rows), 20)
        self.assertEqual(next(row for row in rows if row["id"] == key),
                         dict(id=key, keyword="desk tray", maxUsd=12, state="succeeded",
                              attempt=1, error=None, calls=1))
        execute.assert_not_called()
        self.first.cancel()

    def test_selection_link(self):
        key = str(uuid.uuid4())
        selection = Run(self.db,key)
        selection.claim(dict(action="search",runId=key))
        selection.finish({"result":{"items":[{"id":"lamp"}],"maxUsd":"20"}})
        job = dict(selectionId=key,pid="lamp",maxUsd="20")
        self.first.check_selection(job)
        for invalid in (dict(pid="other"),dict(maxUsd="21"),dict(selectionId=self.key)):
            with self.assertRaisesRegex(ExternalError,"SELECTION_MISMATCH"):
                self.first.check_selection(job|invalid)
        self.assertEqual(selection.trace()["result"]["state"],"succeeded")
        self.first.cancel()

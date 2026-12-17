"""真实任务库中用独立合成商品验证故障重试和版本隔离。"""
import os
import secrets
import unittest

from knowledge import process
from runtime import connect


@unittest.skipUnless(os.getenv("EC2_MODE") == "test" and os.getenv("EC2_WORKER_PASSWORD"), "需要任务测试库")
class KnowledgeTests(unittest.TestCase):
    def test_retry(self):
        from psycopg.errors import LockNotAvailable
        pid = -secrets.randbits(58)
        initial = dict(action="sync", id=pid, event=1, version=1, title="First", description="Desk lamp")
        revised = dict(initial, event=2, version=2, title="Revised")
        query = dict(action="knowledge", id=pid)
        with connect() as db, connect() as peer:
            process(db, initial)
            process(db, dict(action="note",id=pid,note="USB",revision=0))
            with db.transaction():
                db.execute("SELECT 1 FROM agent.product_knowledge WHERE product_id=%s FOR UPDATE",(pid,))
                peer.execute("SET lock_timeout='100ms'")
                with self.assertRaises(LockNotAvailable):
                    process(peer, revised)
                self.assertEqual(process(db, query)["version"],1)
            process(peer, revised)
            process(db, initial)
            self.assertEqual(process(db, query)["title"],"Revised")
            process(peer,dict(initial,event=3,version=None,title=None,description=None))
            process(db,revised)
            result=process(db,query)
            self.assertIsNone(result["title"])
            self.assertEqual(result["note"],"USB")

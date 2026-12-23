import unittest
from unittest.mock import patch

import agent
from providers import ExternalError, Supplier


class AgentTest(unittest.TestCase):
    def setUp(self):
        self.job = dict(pid="sample-lamp", action="copy", live=False)
        self.sample = agent.execute(self.job, {})

    def test_request_audit(self):
        from unittest.mock import Mock, call
        run = Mock()
        with patch("sys.addaudithook") as register, patch("agent.execute"):
            agent.measured_execute(self.job, {}, run)
        audit = register.call_args.args[0]
        for url in (Supplier.base+"product/listV2?keyWord=example", Supplier.base+"authentication/getAccessToken",
                    "https://apinebula.ai/v1/chat/completions", "https://example.org/product/listV2?"):
            audit("urllib.Request", (url, None, {"Authorization":"synthetic"}))
        self.assertEqual(run.step.call_args_list, [call("cj_list_http", "requested"),
                                                   call("model_http", "requested")])

    def test_fixture(self):
        self.assertEqual(self.sample["tokens"], 0)
        self.assertEqual(agent.execute(self.job, {}), self.sample)

    def test_validation(self):
        for invalid in ({"title": ""}, {"description": "In stock"}, {"tags": "TEXT"},
                        {"metaDescription": "a"*161}, {"price": 1}, {"title": "<script>"}):
            with self.assertRaises(ValueError):
                agent.validate(self.sample["content"] | invalid)

    def test_parent(self):
        previous = self.sample["content"]
        with patch("agent.generate",return_value=(dict(previous,title="LED Lamp"), 123)) as model:
            result = agent.execute(dict(self.job,live=True,previous=previous,feedback="shorter"), {})
            self.assertEqual(model.call_args.args[2], {"reason":"shorter","previous":previous})
            self.assertEqual(result["tokens"], 123)

    def test_revision_quality(self):
        old=self.sample["content"]
        for reason,changes,error in [
                ("shorter",dict(title="  "+old["title"].upper()),"REVISION_UNCHANGED"),
                ("title under 8 characters",dict(title="LED Lamp"),"REVISION_LENGTH"),
                ("SEO 标题不超过 5 个字符",dict(title="Lamp"),"REVISION_LENGTH")]:
            with patch("agent.generate",return_value=(old|changes, 120)):
                with self.assertRaisesRegex(ExternalError,error):
                    agent.execute(dict(self.job,live=True,previous=old,feedback=reason),{})
        agent.check_revision(dict(old,title="LED Lamp"),dict(previous=old,reason="title at most 8 chars"))

    def test_candidates(self):
        row = dict(pid="x",nameEn="Lamp",sellPrice="9.99",warehouseInventoryNum=1)
        result = agent.candidates([row, dict(row,warehouseInventoryNum=None), dict(row,sellPrice="11"),
                                   dict(row,warehouseInventoryNum=0)],10)
        self.assertEqual(len(result["items"]),1)
        self.assertEqual(result["rejected"],["STOCK_UNKNOWN","PRICE","EMPTY"])

    def test_supply(self):
        us = dict(countryCode="US",verifiedWarehouse=1,cjInventory=2,factoryInventory=8)
        entry = dict(vid="v1",inventory=[us,dict(us,countryCode="CN"),dict(us,verifiedWarehouse=0)])
        variant = dict(vid="v1",variantKey="White",variantNameEn="X"*138,variantSellPrice=19.5)
        snapshot = dict(product=dict(pid="x",productNameEn="Lamp",variants=[variant]),
                        stock=dict(variantInventories=[entry]),captured="synthetic")
        self.assertEqual(agent.verified(snapshot)["variants"][0]["warehouse"],2)
        self.assertEqual(agent.verified(snapshot)["variants"][0]["name"],"White")
        for price in (None,0,-1,"10 -- 20","NaN"):
            variant["variantSellPrice"] = price
            with self.assertRaises(ExternalError):
                agent.verified(snapshot)
        variant["variantSellPrice"] = 10
        for rows in ([],[entry,entry],[dict(entry,inventory=[dict(factoryInventory=8)])],
                     [dict(entry,inventory=[dict(us,cjInventory=None)])],
                     [dict(entry,inventory=[dict(us,cjInventory=0)])]):
            snapshot["stock"]["variantInventories"] = rows
            with self.assertRaises(ExternalError):
                agent.verified(snapshot)

    def test_disabled_no_retry(self):
        with patch("providers.call") as transport:
            transport.return_value = dict(code=1600014, message="private")
            source = Supplier(dict(CJ_ENABLED="true",CJ_API_KEY="synthetic"),transport)
            with self.assertRaisesRegex(ExternalError,"^CJ_1600014$"):
                source.search("lamp")
            with self.assertRaisesRegex(ExternalError,"FORBIDDEN"):
                source.get("order/createOrder",{})
            self.assertEqual(transport.call_count,1)


if __name__ == "__main__":
    unittest.main()

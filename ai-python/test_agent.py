import unittest
from unittest.mock import patch

import agent
from providers import ExternalError, Supplier


class AgentTest(unittest.TestCase):
    def setUp(self):
        self.job = dict(pid="sample-lamp", action="copy", live=False)
        self.sample = agent.execute(self.job, {})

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
        with patch("agent.generate",return_value=(previous, 123)) as model:
            result = agent.execute(dict(self.job,live=True,previous=previous,feedback="shorter"), {})
            self.assertEqual(model.call_args.args[2], {"reason":"shorter","previous":previous})
            self.assertEqual(result["tokens"], 123)

    def test_candidates(self):
        row = dict(pid="x",nameEn="Lamp",sellPrice="9.99",warehouseInventoryNum=1)
        result = agent.candidates([row, dict(row,warehouseInventoryNum=None), dict(row,sellPrice="11"),
                                   dict(row,warehouseInventoryNum=0)],10)
        self.assertEqual(len(result["items"]),1)
        self.assertEqual(result["rejected"],["STOCK_UNKNOWN","PRICE","EMPTY"])

    def test_supply(self):
        entry = dict(vid="v1",inventory=[dict(cjInventory=2,factoryInventory=8)])
        snapshot = dict(product=dict(pid="x",productNameEn="Lamp",variants=[dict(vid="v1",variantNameEn="A")]),
                        stock=dict(variantInventories=[entry]),captured="synthetic")
        self.assertEqual(agent.verified(snapshot)["variants"][0]["warehouse"],2)
        for rows in ([],[entry,entry],[dict(entry,inventory=[dict(factoryInventory=8)])]):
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

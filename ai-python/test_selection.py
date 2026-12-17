import unittest
from unittest.mock import Mock, patch
from agent import candidates, execute
from providers import ExternalError
from selection import plan, select


class SelectionTests(unittest.TestCase):
    def test_price_changed(self):
        with patch("agent.Supplier"), patch("agent.verified") as verify, patch("agent.generate") as model:
            verify.return_value = {"variants":[{"usd":"20.01"}]}
            with self.assertRaisesRegex(ExternalError, "OVER_BUDGET"):
                execute(dict(pid="lamp", action="copy", maxUsd="20", live=True), {})
            model.assert_not_called()

    def test_planning(self):
        for query in ("请帮我找一款白色台灯，预算20美元", "find a white desk lamp under $20",
                      "white desk lamp up to 20 USD"):
            self.assertEqual(plan(query, 25), (["white","desk","lamp"],20))
        self.assertEqual(plan("台灯最高50美元", 25)[1], 25)
        for query in ("不要白色台灯", "未知品类", "台灯预算0美元", "lamp $10 $20"):
            with self.assertRaises(ExternalError):
                plan(query, 20)

    def test_ranking(self):
        source = Mock()
        def item(pid, name, price):
            return dict(pid=pid, nameEn=name, sellPrice=price, warehouseInventoryNum=8)
        source.search.return_value = [item("x","Car Driving Lamp",1),item("a","Desktop Lamp",8),
                                      item("b","Desk Lamp",19),item("c","Desk Lamp",21)]
        result = select(source, "台灯预算20美元", 25, candidates)
        self.assertEqual([i["id"] for i in result["items"]],["b","a"])
        self.assertCountEqual(result["rejected"],["PRICE","UNRELATED"])
        source.search.assert_called_once_with("desk lamp")

    def test_bounded(self):
        source = Mock()
        source.search.return_value = []
        self.assertEqual(select(source, "台灯", 25, candidates)["keywords"],["desk lamp","desktop light"])
        self.assertEqual(source.search.call_count,2)
        source.search.side_effect = ExternalError("CJ_1600201")
        with self.assertRaises(ExternalError):
            select(source, "台灯", 25, candidates)
        self.assertEqual(source.search.call_count,3)

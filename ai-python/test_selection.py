import unittest
from unittest.mock import Mock, patch
from agent import candidates, execute
from providers import ExternalError
from selection import plan, select


class SelectionTests(unittest.TestCase):
    def test_combined_conditions(self):
        source=Mock()
        item=dict(pid="p", nameEn="Cable clips", warehouseInventoryNum=20, sellPrice="9")
        source.search.return_value=[None,dict(item,nameEn=""),dict(item,warehouseInventoryNum=19),item]
        for demand in ["美国仓理线夹，库存至少20件，预算10美元","cable clip under $10, at least 20 in stock"]:
            result=select(source,demand,25,candidates)
            self.assertEqual(result["minStock"],20)
            self.assertEqual(len(result["items"]),1)
            self.assertCountEqual(result["rejected"],["INVALID_NAME","INVALID_NAME","LOW_STOCK"])
        for invalid in ["理线夹库存至少0件","cable clip at least 2 in stock at least 3 in stock"]:
            with self.assertRaises(ExternalError):
                select(source,invalid,25,candidates)
        with patch("agent.Supplier"),patch("agent.verified") as verify,patch("agent.generate") as model:
            verify.return_value=dict(variants=[dict(usd="8",warehouse=19)])
            with self.assertRaisesRegex(ExternalError,"NO_VERIFIED_STOCK"):
                execute(dict(pid="p",action="copy",maxUsd="10",minStock=20,live=True),{})
            model.assert_not_called()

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

    def test_desk_storage_and_price_limits(self):
        for query, terms, limit in [
            ("桌面收纳盒，预算15美元", ["desk","organizer"],15),
            ("帮我找黑色笔筒，最高 8 美元", ["black","pen","holder"],8),
            ("理线夹", ["cable","clip"],25),
            ("显示器支架", ["monitor","stand"],25),
            ("desk organizer under 10", ["desk","organizer"],10),
            ("desk tray below $8.50", ["desk","tray"],8.5),
            ("pen holder up to 50", ["pen","holder"],25),
        ]:
            self.assertEqual(plan(query,25),(terms,limit))
        for query in ["desk tray under 1.234", "desk stand under -5", "pen holder under 30 euros",
                      "pen holder under 15 below 12", "desk tray below", "desk stand above 15"]:
            with self.assertRaises(ExternalError,msg=query):
                plan(query,25)

    def test_supplier_price_range(self):
        prices = ["2.02 -- 4.86","5-32","-1","20--10","0--1","5 USD","21.99","2--3--4"]
        rows = [dict(pid=str(i),nameEn="Desktop organizer",sellPrice=value,warehouseInventoryNum=3)
                for i,value in enumerate(prices)]
        result = candidates(rows, 20)
        self.assertEqual([(r["usd"],r["highUsd"]) for r in result["items"]],[("2.02","4.86"),("5","32")])
        self.assertEqual(result["rejected"],["PRICE"]*6)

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

    def test_distant_title_terms_are_not_a_category(self):
        source=Mock()
        source.search.return_value=[
            dict(pid=str(i),nameEn=name,sellPrice="3 -- 7",warehouseInventoryNum=2)
            for i,name in enumerate(["Under Desk Magnetic Cord Clip Wire Organizer","Bamboo Desktop Drawer Organizer"])]
        result=select(source,"桌面收纳盒",15,candidates)
        self.assertEqual([item["id"] for item in result["items"]],["1"])

    def test_bounded(self):
        source = Mock()
        source.search.return_value = []
        self.assertEqual(select(source, "台灯", 25, candidates)["keywords"],["desk lamp","desktop light"])
        self.assertEqual(source.search.call_count,2)
        source.search.side_effect = ExternalError("CJ_1600201")
        with self.assertRaises(ExternalError):
            select(source, "台灯", 25, candidates)
        self.assertEqual(source.search.call_count,3)

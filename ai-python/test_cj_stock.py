import unittest
from unittest.mock import Mock
from cj_stock import read_stock, ExternalError


class StockTests(unittest.TestCase):
    def test_stock(self):
        supplier = Mock()
        job = dict(pid="p", vid="v", origin="US")
        row = dict(countryCode="US", cjInventory=0, factoryInventory=4)
        variant = dict(vid="v", inventory=[row,dict(row,countryCode="CN",cjInventory=20)])
        supplier.get.return_value = dict(variantInventories=[variant])
        self.assertEqual(read_stock(supplier,job),dict(cjInventory=0,factoryInventory=4))
        supplier.get.assert_called_once_with("product/stock/getInventoryByPid", {"pid":"p"})
        for invalid in ([], [variant,variant], [dict(variant,vid="other")],
                        [dict(variant,inventory=[row,row])], [dict(variant,inventory=[])],
                        *[[dict(variant,inventory=[dict(row,cjInventory=n)])] for n in (True,None,-1,2**31)]):
            supplier.get.return_value = {"variantInventories":invalid}
            with self.assertRaises(ExternalError):
                read_stock(supplier,job)

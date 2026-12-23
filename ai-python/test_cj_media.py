import unittest
from unittest.mock import Mock

from cj_media import images, preview
from providers import Supplier, ExternalError


class MediaTests(unittest.TestCase):
    def test_photo(self):
        from unittest.mock import patch
        from cj_media import photo
        supplier=Mock()
        item=dict(pid="p",variants=[dict(vid="v",variantImage="https://cf.cjdropshipping.com/img.jpg")])
        supplier.get.return_value=item
        with patch("urllib.request.build_opener") as build:
            with self.assertRaisesRegex(ExternalError,"INVALID_MAPPING"):
                photo(supplier,"p","bad")
            build.assert_not_called()
            read=build.return_value.open.return_value.__enter__.return_value.read
            read.return_value=bytes.fromhex("ffd8ff")
            self.assertTrue(photo(supplier,"p","v")["specific"])
            for data in [b"<html>",bytes.fromhex("ffd8ff")+bytes(3000000)]:
                read.return_value=data
                with self.assertRaisesRegex(ExternalError,"NO_IMAGE"):
                    photo(supplier,"p","v")

    def test_images(self):
        a = "https://cf.cjdropshipping.com/a.jpg"
        b = "https://oss-cf.cjdropshipping.com/b.jpg"
        for gallery in ([a,b], a+","+b, '["'+a+'","'+b+'"]'):
            self.assertEqual(images(dict(productImageSet=gallery, bigImage=a)), [a,b])
            self.assertEqual(images(dict(productImageSet=gallery), dict(variantImage=b)), [b,a])
        self.assertEqual(images(dict(productImageSet="[broken", productImage=a)), [a])
        self.assertEqual(images(dict(productImageSet=[None,"http://localhost",a.replace(".com/",".com.evil/")])), [])

    def test_freight(self):
        transport = Mock(return_value={"code":200,"data":[{"logisticPrice":4}]})
        supplier = Supplier(dict(CJ_ENABLED="true",CJ_API_KEY="synthetic"), transport)
        supplier._expires = float("inf")
        self.assertEqual(supplier.freight_us("variant", "CN"), [{"logisticPrice":4}])
        url, _, body = transport.call_args.args
        self.assertTrue(url.endswith("/logistic/freightCalculate"))
        self.assertEqual(body,dict(startCountryCode="CN",endCountryCode="US",products=[dict(vid="variant",quantity=1)]))
        with self.assertRaises(ExternalError):
            supplier.freight_us("", "US")
        with self.assertRaises(ExternalError):
            supplier.get("order/createOrder", {})
        transport.assert_called_once()

    def test_preview(self):
        row = dict(countryCode="CN", cjInventory=0, factoryInventory=23)
        stock = dict(variantInventories=[dict(vid="v", inventory=[row])])
        variant = dict(vid="v", variantSku="sku", variantImage="https://cf.cjdropshipping.com/a")
        snapshot = dict(product=dict(pid="p", variants=[variant]), stock=stock, captured="test")
        quotes = [dict(logisticName="ground", logisticPrice=3)]
        result = preview(snapshot, "v", "CN", quotes)
        self.assertEqual((result["warehouse"], result["factory"], result["rights"]), (0, 23, "unconfirmed"))
        for args in [("v","US",quotes), ("other","CN",quotes), ("v","CN",[])]:
            with self.assertRaises(ValueError):
                preview(snapshot, *args)
        row["factoryInventory"] = 0
        with self.assertRaisesRegex(ValueError, "STOCK"):
            preview(snapshot, "v", "CN", quotes)

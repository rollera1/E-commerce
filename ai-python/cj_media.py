"""沿用 1.0 cj_mapper._images 的主图与图集解析，优先使用当前规格原图。"""
import json
from urllib.parse import urlsplit


def images(product, variant=None):
    gallery = product.get("productImageSet") or []
    if isinstance(gallery, str):
        try:
            gallery = json.loads(gallery) if gallery.lstrip().startswith("[") else gallery.split(",")
        except ValueError:
            gallery = []
    if not isinstance(gallery, list):
        gallery = []
    candidates = [(variant or {}).get("variantImage"), product.get("bigImage"),
                  product.get("productImage"), *gallery]
    result = []
    for value in candidates:
        if not isinstance(value, str):
            continue
        url = value.strip()
        try:
            parsed = urlsplit(url)
        except ValueError:
            continue
        if parsed.scheme == "https" and parsed.netloc in {
                "cf.cjdropshipping.com", "oss-cf.cjdropshipping.com"} and url not in result:
            result.append(url)
    return result


def preview(snapshot, vid, origin, routes):
    """核对单个规格及发货地，保留工厂报数和仓库库存的区别。"""
    product = snapshot["product"]
    pid = str(product.get("pid") or product.get("id") or "")
    variants = [v for v in product["variants"] if v.get("vid") == vid]
    stocks = [v for v in snapshot["stock"]["variantInventories"] if v.get("vid") == vid]
    if not pid or not vid or len(variants) != 1 or len(stocks) != 1 or origin not in ("CN", "US"):
        raise ValueError("VARIANT")
    variant = variants[0]
    if str(variant.get("pid", pid)) != pid or str(snapshot["stock"].get("pid", pid)) != pid:
        raise ValueError("PRODUCT")
    available = [r for r in stocks[0]["inventory"] if r["countryCode"] == origin]
    if len(available) != 1:
        raise ValueError("ORIGIN")
    warehouse, factory = (available[0].get(k) for k in ("cjInventory", "factoryInventory"))
    if not all(type(n) is int and n >= 0 for n in (warehouse, factory)) or not warehouse + factory:
        raise ValueError("STOCK")
    quotes = [r for r in routes if not r.get("error") and not r.get("errorEn") and r.get("logisticName")
              and type(r.get("logisticPrice")) in (int, float) and 0 <= r["logisticPrice"] < float("inf")]
    if not quotes:
        raise ValueError("NO_ROUTE")
    urls = images(product, variant)
    if not urls:
        raise ValueError("NO_IMAGE")
    return dict(pid=pid, vid=vid, sku=variant["variantSku"], origin=origin, warehouse=warehouse,
                factory=factory, urls=urls, quote=min(quotes, key=lambda q: q["logisticPrice"]),
                captured=snapshot["captured"], rights="unconfirmed")


def photo(supplier, pid, vid):
    """仅下载指定商品当前规格的 CJ 图片，禁止转发认证信息和跟随重定向。"""
    from base64 import b64encode
    from providers import ExternalError, NoRedirect
    from urllib.request import build_opener, ProxyHandler
    product = supplier.get("product/query", {"pid":pid})
    variants = [v for v in product.get("variants") or [] if v.get("vid") == vid]
    if str(product.get("pid") or product.get("id")) != pid or len(variants) != 1:
        raise ExternalError("INVALID_MAPPING")
    variant = variants[0]
    urls = images(product, variant)
    if not urls:
        raise ExternalError("NO_IMAGE")
    try:
        with build_opener(NoRedirect(), ProxyHandler({})).open(urls[0], timeout=12) as response:
            data = response.read(3_000_001)
        if len(data) <= 3_000_000 and (data.startswith((bytes.fromhex("ffd8ff"), bytes.fromhex("89504e470d0a1a0a")))
                or (data[:4]==b"RIFF" and data[8:12]==b"WEBP")):
            return {"image":b64encode(data).decode("ascii"), "specific":urls[0]==variant.get("variantImage")}
    except OSError:
        pass
    raise ExternalError("NO_IMAGE")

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

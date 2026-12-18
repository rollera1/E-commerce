"""按已绑定的商品、规格、发货国家读取库存，不合并工厂和仓库。"""
from providers import ExternalError


def read_stock(supplier, job):
    pid, vid, origin = job["pid"], job["vid"], job["origin"]
    if not pid or not vid or origin not in ("US", "CN"):
        raise ExternalError("INVALID_MAPPING")
    data = supplier.get("product/stock/getInventoryByPid", {"pid": pid})
    if str(data.get("pid", pid)) != pid:
        raise ExternalError("CJ_WRONG_PRODUCT")
    matches = [r for r in data.get("variantInventories") or [] if str(r.get("vid")) == vid]
    if len(matches) != 1:
        raise ExternalError("UNKNOWN_VARIANT")
    rows = [r for r in matches[0].get("inventory") or [] if r.get("countryCode") == origin]
    if len(rows) != 1:
        raise ExternalError("UNKNOWN_ORIGIN")
    counts = {key: rows[0].get(key) for key in ("cjInventory", "factoryInventory")}
    if any(type(v) is not int or not 0 <= v <= 2147483647 for v in counts.values()):
        raise ExternalError("UNKNOWN_STOCK")
    return counts

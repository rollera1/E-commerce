"""从标准输入读取受限任务，标准输出只返回脱敏的结构化结果。"""
import hashlib
import json
import os
import re
import sys
import time
from decimal import Decimal
from providers import ExternalError, Supplier, config, generate
from selection import select

FIELDS = {"title": 120, "description": 5000, "seoTitle": 70, "metaDescription": 160}
SAMPLE = {"id": "sample-lamp", "name": "Adjustable LED Desk Lamp",
          "features": ["Three brightness settings", "Adjustable arm", "USB power"],
          "source": "SAMPLE", "currency": "USD"}


def text(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError()
    if re.search(r"[<>\x00-\x08]|https?://|\b(?:api[_ -]?key|bearer)\b", value, re.I):
        raise ValueError()
    return value.strip()


def validate(content):
    if not isinstance(content, dict) or set(content) != set(FIELDS) | {"bulletPoints", "tags"}:
        raise ValueError()
    result = {k: text(content[k], length) for k, length in FIELDS.items()}
    for key, low, high, size in [("bulletPoints", 2, 4, 240), ("tags", 1, 20, 60)]:
        values = content[key]
        if not isinstance(values, list) or not low <= len(values) <= high:
            raise ValueError()
        result[key] = [text(v, size) for v in values]
    rendered = json.dumps(result, ensure_ascii=False)
    if re.search(r"in stock|ships immediately|guaranteed|lifetime warranty|medical grade|"
                 r"fda approved|100% waterproof|[\u4e00-\u9fff]", rendered, re.I):
        raise ValueError()
    return result


def check_revision(content, revision):
    """识别无实质变化的返修和明确的标题长度要求，其他意见由商家判断。"""
    def normalized(entry):
        values = entry if isinstance(entry, list) else [entry]
        return [" ".join(v.casefold().split()) for v in values]

    if all(normalized(content[k]) == normalized(revision["previous"][k]) for k in content):
        raise ExternalError("REVISION_UNCHANGED")
    pattern = (r"(?i)(?P<seo>seo\s*)?(?:title|标题)\s*(?:must be\s*)?"
               r"(?P<op>under|at most|no more than|不超过|最多|少于)\s*"
               r"(?P<n>\d{1,3})\s*(?:characters?|chars?|个?字符)")
    for m in re.finditer(pattern,revision["reason"]):
        key = "seoTitle" if m["seo"] else "title"
        limit = int(m["n"]) - int(m["op"].lower() in {"under","少于"})
        if len(content[key]) > limit:
            raise ExternalError("REVISION_LENGTH")


def candidates(rows, ceiling):
    accepted, rejected = [], []
    for row in rows:
        try:
            name = text(row.get("nameEn") or row.get("productNameEn"), 240)
        except (ValueError, AttributeError):
            rejected.append("INVALID_NAME")
            continue
        pid = str(row.get("pid") or row.get("id") or "")
        price = str(row.get("sellPrice") or "").strip()
        # 只识别明确的单价或升序区间，最低价仅用于初筛。
        amount = r"[0-9]{1,7}(?:\.[0-9]{1,2})?"
        match = re.fullmatch(rf"({amount})(?:\s*--?\s*({amount}))?", price)
        stock = row.get("warehouseInventoryNum")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", pid):
            rejected.append("IDENTITY")
        elif type(stock) is not int or stock <= 0:
            rejected.append("STOCK_UNKNOWN" if type(stock) is not int or stock < 0 else "EMPTY")
        elif (not match or not 0 < Decimal(match[1]) <= ceiling
              or (match[2] and Decimal(match[2]) < Decimal(match[1]))):
            rejected.append("PRICE")
        else:
            accepted.append({"id": pid, "name": name,
                             "usd": match[1], "highUsd": match[2], "warehouse": stock})
    return {"items": sorted(accepted, key=lambda r: (Decimal(r["usd"]), r["id"])), "rejected": rejected}


def verified(snapshot):
    product, stock = snapshot["product"], snapshot["stock"]
    pid = str(product.get("pid") or product.get("id") or "")
    if str(stock.get("pid") or pid) != pid:
        raise ValueError()
    variants = []
    for variant in product.get("variants") or []:
        vid = variant.get("vid")
        matches = [v for v in stock.get("variantInventories", []) if v.get("vid") == vid]
        if not vid or len(matches) != 1:
            continue
        rows = [row for row in matches[0].get("inventory") or []
                if row.get("countryCode") == "US" and type(row.get("verifiedWarehouse")) is int
                and row["verifiedWarehouse"] == 1]
        if not rows:
            continue
        def count(key):
            values = [x.get(key) for x in rows]
            return sum(values) if all(type(n) is int and n >= 0 for n in values) else None
        warehouse = count("cjInventory")
        price = str(variant.get("variantSellPrice") or "")
        if warehouse and re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", price) and Decimal(price) > 0:
            for name in (variant.get("variantKey"), variant.get("variantNameEn")):
                try:
                    label = text(name, 100)
                    break
                except ValueError:
                    continue
            else:
                continue
            variants.append({"vid": vid, "warehouse": warehouse, "factory": count("factoryInventory"),
                             "country": "US", "name": label, "usd": price})
    if not variants:
        raise ExternalError("NO_VERIFIED_STOCK")
    return {"source": "CJ", "currency": "USD", "captured": snapshot["captured"], "id": pid,
            "name": text(product.get("productNameEn"), 240), "variants": variants[:50]}


def execute(job, settings, run=None):
    def invoke(name, operation):
        return run.invoke(name, operation) if run else operation()

    action = job["action"]
    if action == "search":
        limit = job["maxUsd"]
        if type(limit) is not int or not 1 <= limit <= 100000:
            raise ValueError()
        return invoke("selection", lambda: select(Supplier(settings), text(job["keyword"], 80), limit, candidates))
    if action != "copy":
        raise ValueError()
    pid = text(job["pid"], 64)
    facts = job.get("snapshot")
    if facts is None:
        if pid == SAMPLE["id"]:
            facts = SAMPLE
        else:
            ceiling = Decimal(job["maxUsd"])
            if not 0 < ceiling <= 100000:
                raise ValueError()
            facts = invoke("verify", lambda: verified(Supplier(settings).snapshot(pid)))
            facts["variants"] = [v for v in facts["variants"] if Decimal(v["usd"]) <= ceiling]
            if not facts["variants"]:
                raise ExternalError("OVER_BUDGET")
            facts["variants"] = [v for v in facts["variants"] if v["warehouse"] >= job.get("minStock", 1)]
            if not facts["variants"]:
                raise ExternalError("NO_VERIFIED_STOCK")
    if facts["id"] != pid or facts["currency"] != "USD":
        raise ValueError()
    feedback = job.get("feedback") or ""
    if feedback:
        feedback = text(feedback, 500)
    if job["live"] is True:
        revision = {"reason": feedback, "previous": validate(job["previous"])} if feedback else ""
        content, tokens = invoke("generate", lambda: generate(settings, facts, revision))
        if revision:
            check_revision(validate(content), revision)
        mode = "MODEL"
    elif job["live"] is False and facts == SAMPLE:
        title = facts["name"]
        features = facts["features"]
        if feedback:
            features = list(reversed(features))
        description = title + ". " + ". ".join(features) + "."
        content = dict(title=title, description=description, bulletPoints=features, seoTitle=title,
                       metaDescription=description, tags=["desk lamp", "LED"])
        tokens, mode = 0, "FIXTURE"
    else:
        raise ValueError()
    digest = hashlib.sha256(json.dumps(facts, sort_keys=True).encode()).hexdigest()
    return {"mode": mode, "snapshot": facts, "sha256": digest, "tokens": tokens if type(tokens) is int else None,
            "content": validate(content), "steps": ["facts", "generate", "validate"]}


def measured_execute(job, settings, run):
    """工作进程只处理一个任务。仅记录请求类别，不保存地址、参数或请求头。"""
    def audit(event, args):
        if event != "urllib.Request":
            return
        if args[0].startswith(Supplier.base + "product/listV2?"):
            run.step("cj_list_http", "requested")
        elif args[0] == "https://apinebula.ai/v1/chat/completions":
            run.step("model_http", "requested")

    sys.addaudithook(audit)
    return execute(job, settings, run)


def main():
    started = time.monotonic()
    try:
        job = json.loads(sys.stdin.buffer.read(65536))
        if job["action"] == "photo":
            from cj_media import photo
            result = {"result":photo(Supplier(config()),job["pid"],job["vid"])}
        elif job["action"] == "inventory":
            from cj_stock import read_stock
            result = {"result": read_stock(Supplier(config()), job)}
        elif job["action"] == "answer":
            from support import answer
            result = {"result":answer(job)}
        elif job["action"] in {"sync","note","knowledge"}:
            from knowledge import dispatch
            result = {"result":dispatch(job)}
        elif os.getenv("EC2_WORKER_PASSWORD"):
            from runtime import dispatch
            result = dispatch(job, config(), measured_execute)
        else:
            result = {"result": execute(job, config())}
    except ExternalError as error:
        result = {"error": str(error)}
    except (KeyError, ValueError, TypeError, AttributeError):
        result = {"error": "INVALID_INPUT_OR_OUTPUT"}
    except Exception:
        result = {"error": "UNAVAILABLE"}
    result["durationMs"] = round(1000 * (time.monotonic() - started))
    print(json.dumps(result))


if __name__ == "__main__":
    main()

"""将可识别的需求转换为有次数上限的只读检索。"""
import re
from decimal import Decimal
from providers import ExternalError

WORDS = {"桌面台灯": "desk lamp", "台灯": "desk lamp", "手机壳": "phone case",
         "水杯": "water bottle", "背包": "backpack", "收纳盒": "storage box",
         "白色": "white", "黑色": "black", "便携": "portable", "可折叠": "foldable",
         "无线": "wireless", "可充电": "rechargeable"}
FILLER = r"帮我|推荐|寻找|想要|筛选|找|一款|一个|适合|美国市场|美国仓|美仓|的|请|预算|价格|单价|以内|以下"
LIMIT = r"(?:不超过|最高|最多|under|up to|below|<=)?\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*(?:美元|美金|usd|dollars?)"
ALIASES = {"desk": "desktop", "lamp": "light", "phone": "smartphone", "case": "cover"}


def plan(query, ceiling):
    query = query.lower()
    if re.search(r"不要|排除|至少|以上|不低于|[><]|\b(?:not|without|over|minimum)\b", query):
        raise ExternalError("REFINE_QUERY")
    query = re.sub(r"\$(\d+(?:\.\d{1,2})?)(?![\d.]|\s*(?:usd|美元|美金|dollars?))", r"\1 usd", query)
    budgets = re.findall(LIMIT, query)
    if len(budgets) > 1:
        raise ExternalError("REFINE_QUERY")
    if budgets:
        ceiling = min(Decimal(budgets[0]), ceiling)
        query = re.sub(LIMIT, " ", query)
    for word, replacement in WORDS.items():
        query = query.replace(word, " "+replacement+" ")
    query = re.sub(FILLER, " ", query)
    query = re.sub(r"\b(?:find|me|a|an|please|for|i need|show|us warehouse)\b", " ", query)
    query = re.sub(r"[,，。]", " ", query)
    if not re.fullmatch(r"[a-z0-9 -]+", query) or ceiling <= 0:
        raise ExternalError("REFINE_QUERY")
    terms = list(dict.fromkeys(re.findall(r"[a-z0-9]+", query)))
    attributes = {"white", "black", "portable", "foldable", "wireless", "rechargeable"}
    if not 1 <= len(terms) <= 8 or not any(t.isalpha() and t not in attributes for t in terms):
        raise ExternalError("REFINE_QUERY")
    return terms, ceiling


def select(source, query, ceiling, candidates):
    terms, ceiling = plan(query, ceiling)
    primary = " ".join(terms)
    alternate = " ".join(ALIASES.get(t, t) for t in terms)
    history, rejected = [], []
    for keyword in dict.fromkeys([primary, alternate]):
        history.append(keyword)
        page = candidates(source.search(keyword), ceiling)
        rejected.extend(page["rejected"])
        found = {}
        for item in page["items"]:
            words = set(re.findall(r"[a-z0-9]+", item["name"].lower()))
            matches = []
            for term in terms:
                alias = ALIASES.get(term, term)
                choices = (term, term+"s", alias, alias+"s")
                match = next((w for w in choices if w in words), None)
                if match:
                    matches.append(match)
            if len(matches) != len(terms):
                rejected.append("UNRELATED")
                continue
            item["matches"] = matches
            item["exact"] = sum(t == w for t,w in zip(terms,matches))
            found[item["id"]] = item
        if found:
            break
    ranked = sorted(found.values(), key=lambda x: (-x["exact"], Decimal(x["usd"]), -x["warehouse"], x["id"]))
    return dict(items=ranked, rejected=rejected, keywords=history, maxUsd=str(ceiling))

"""将可识别的需求转换为有次数上限的只读检索。"""
import re
from decimal import Decimal
from providers import ExternalError

WORDS = {"桌面收纳盒": "desk organizer", "桌面收纳架": "desk organizer",
         "桌面收纳": "desk organizer", "桌面整理": "desk organizer",
         "笔筒": "pen holder", "笔袋": "pencil case", "文件架": "file organizer",
         "显示器支架": "monitor stand", "笔记本支架": "laptop stand", "手机支架": "phone stand",
         "理线夹": "cable clip", "理线器": "cable organizer", "理线盒": "cable box",
         "桌面托盘": "desk tray", "抽屉收纳": "drawer organizer",
         "木质": "wooden", "透明": "clear", "金属": "metal", "塑料": "plastic",
         "桌面台灯": "desk lamp", "台灯": "desk lamp", "手机壳": "phone case",
         "水杯": "water bottle", "背包": "backpack", "收纳盒": "storage box",
         "白色": "white", "黑色": "black", "便携": "portable", "可折叠": "foldable",
         "无线": "wireless", "可充电": "rechargeable"}
FILLER = r"帮我|推荐|寻找|想要|筛选|找|一款|一个|适合|美国市场|美国仓|美仓|的|请|预算|价格|单价|以内|以下"
LIMIT = r"(?:不超过|最高|最多|under|up to|below|<=)?\s*\$?\s*(\d+(?:\.\d{1,2})?)\s*(?:美元|美金|usd|dollars?)"
ALIASES = {"desk": "desktop", "lamp": "light", "phone": "smartphone", "case": "cover"}


STOCK = re.compile(r"(?:库存(?:不少于|至少|不低于)|至少有?|(?:minimum stock(?: of)?|at least)\s+)"
                   r"\s*([1-9]\d{0,5})\s*(?:件(?:库存)?|个(?:库存)?|(?:units? )?in stock\b)", re.I)


def constraints(query):
    matches = STOCK.findall(query)
    if len(matches)>1:
        raise ExternalError("REFINE_QUERY")
    rest = STOCK.sub(" ", query)
    if re.search(r"库存|\b(?:stock|at least)\b", rest, re.I):
        raise ExternalError("REFINE_QUERY")
    return rest, int(matches[0]) if matches else 1


def plan(query, ceiling):
    query = query.lower()
    # 排除其他货币及非上限条件，防止数字变为普通关键词。
    if re.search(r"\b(?:eur|euros?|gbp|pounds?|cny|above|minimum|between|over)\b|(?:^|\s)-\d",query):
        raise ExternalError("REFINE_QUERY")
    query = re.sub(r"\b(under|below|up to)\s+(\d+(?:\.\d{1,2})?)(?![\w.]|\s*(?:usd|dollars?))",
                   r"\1 \2 usd",query)
    if re.search(r"不要|排除|至少|以上|不低于|[><]|\b(?:not|without|over|minimum)\b", query):
        raise ExternalError("REFINE_QUERY")
    query = re.sub(r"\$(\d+(?:\.\d{1,2})?)(?![\d.]|\s*(?:usd|美元|美金|dollars?))", r"\1 usd", query)
    budgets = re.findall(LIMIT, query)
    if len(budgets) > 1:
        raise ExternalError("REFINE_QUERY")
    if budgets:
        ceiling = min(Decimal(budgets[0]), ceiling)
        query = re.sub(LIMIT, " ", query)
    if re.search(r"\b(?:under|below|up to|budget|price|usd|dollars?)\b",query):
        raise ExternalError("REFINE_QUERY")
    for word, replacement in WORDS.items():
        query = query.replace(word, " "+replacement+" ")
    query = re.sub(FILLER, " ", query)
    query = re.sub(r"\b(?:find|me|a|an|please|for|i need|show|us warehouse)\b", " ", query)
    query = re.sub(r"[,，。]", " ", query)
    if not re.fullmatch(r"[a-z0-9 -]+", query) or ceiling <= 0:
        raise ExternalError("REFINE_QUERY")
    terms = list(dict.fromkeys(re.findall(r"[a-z0-9]+", query)))
    attributes = {"white", "black", "portable", "foldable", "wireless", "rechargeable","wooden","clear","metal","plastic"}
    if not 1 <= len(terms) <= 8 or not any(t.isalpha() and t not in attributes for t in terms):
        raise ExternalError("REFINE_QUERY")
    return terms, ceiling


def select(source, query, ceiling, candidates):
    query, minimum = constraints(query)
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
            if item["warehouse"] < minimum:
                rejected.append("LOW_STOCK")
                continue
            title = re.findall(r"[a-z0-9]+", item["name"].lower())
            words = set(title)
            matches = []
            for term in terms:
                alias = ALIASES.get(term, term)
                choices = (term, term+"s", alias, alias+"s")
                match = next((w for w in choices if w in words), None)
                if match:
                    matches.append(match)
            # 类目中心词需出现在同一短语内，避免长标题中无关词拼成假匹配。
            category = [word for word in matches if word not in {"black", "white", "clear", "metal", "plastic",
                        "wooden", "portable", "wireless", "foldable", "rechargeable"}]
            adjacent = any(set(category).issubset(title[i:i+len(category)+1]) for i in range(len(title)))
            if len(matches) != len(terms) or not adjacent:
                rejected.append("UNRELATED")
                continue
            item["matches"] = matches
            item["exact"] = sum(t == w for t,w in zip(terms,matches))
            found[item["id"]] = item
        if found:
            break
    ranked = sorted(found.values(), key=lambda x: (-x["exact"], Decimal(x["usd"]), -x["warehouse"], x["id"]))
    return dict(minStock=minimum, items=ranked, rejected=rejected, keywords=history, maxUsd=str(ceiling))

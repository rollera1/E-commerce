"""仅根据当前有效资料中的原句回答，无法确认对象或关键属性时转人工。"""
import re

FILLER = set("what how does do the is it its this that can you me tell about a an of to and in with are for have has i my please which".split())
ATTRIBUTES = {
    "color": set("color colour white black red orange yellow green blue purple gray grey brown pink silver gold beige clear".split()),
    "material": set("material wood wooden metal steel plastic acrylic bamboo aluminum aluminium ceramic glass leather fabric silicone".split()),
}


def words(text):
    return set(re.findall(r"[a-z0-9]+", text.lower())) - FILLER


def answer(job):
    question = job["question"].lower()
    if re.search(r"\b(human|agent|representative|refund|cancel|return|complaint|order|tracking|ignore|password)\b", question):
        return {"handoff": True}
    knowledge = job["knowledge"]
    if knowledge.get("status") != "READY":
        return {"handoff": True}
    terms = words(question)
    previous = job.get("previous") or {}
    follow = bool(re.search(r"\b(it|its|that|this|more)\b", question))
    if follow and previous.get("stale"):
        return {"handoff": True}
    if terms in ({"details"}, {"more"}, {"product"}, {"description"}, {"more", "details"}):
        return {"answer": knowledge["description"], "source": "Product description"}

    if terms.intersection({"made", "material"}):
        terms -= {"made", "material"}
        terms.add("material")
    if "colour" in terms:
        terms.remove("colour")
        terms.add("color")
    if not terms:
        return {"handoff": True}

    # 上轮问题与引用共同出现的对象可以约束本轮指代，避免把其他部件的属性当答案。
    subject = set()
    if follow and previous.get("answer"):
        ignored = set().union(*ATTRIBUTES.values(), {"made", "details", "more", "power"})
        evidence = words(previous["answer"]) - ignored
        subject = words(previous["question"]) & evidence
        # 连续代词不再含对象名，仅从上一轮有效引用中继承唯一对象。
        if not subject and re.search(r"\b(it|its|that|this)\b", previous["question"].lower()):
            if len(evidence) != 1:
                return {"handoff": True}
            subject = evidence
    candidates = {}
    for field, label in (("note", "Merchant note"), ("description", "Product description"), ("title", "Product title")):
        for fragment in re.split(r"(?<=[.!?])\s+|\n+", knowledge[field]):
            tokens = words(fragment)
            if subject and not subject.issubset(tokens):
                continue
            if all(term in tokens or tokens.intersection(ATTRIBUTES.get(term, ())) for term in terms):
                candidates.setdefault(fragment, label)
    if len(candidates) != 1:
        return {"handoff": True}
    fragment, label = next(iter(candidates.items()))
    return {"answer": fragment, "source": label}

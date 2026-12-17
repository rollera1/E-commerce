"""以在售商品的原文回答问题，缺少依据时交由商家。"""
import re


def answer(job):
    question = job["question"].lower()
    if re.search(r"\b(human|agent|representative|refund|cancel|return|complaint|order|tracking|ignore|password)\b",question):
        return {"handoff":True}
    knowledge = job["knowledge"]
    if knowledge.get("status") != "READY":
        return {"handoff":True}
    terms = set(re.findall(r"[a-z0-9]+",question)) - set(
        "what how does do the is it this that can you me tell about a an of to and in with are for have has i my please".split())
    if terms in ({"details"},{"more"},{"product"},{"description"},{"more","details"}):
        return {"answer":knowledge["description"],"source":"Product description"}
    candidates = []
    for field,label in (("note","Merchant note"),("description","Product description"),("title","Product title")):
        for fragment in re.split(r"(?<=[.!?])\s+|\n+",knowledge[field]):
            words=set(re.findall(r"[a-z0-9]+",fragment.lower()))
            score=len(terms & words)
            if score:
                candidates.append((score,fragment,label))
    if not candidates:
        return {"handoff":True}
    score,fragment,label=max(candidates,key=lambda row:row[0])
    if score*2<len(terms):
        return {"handoff":True}
    return {"source":label,"answer":fragment}

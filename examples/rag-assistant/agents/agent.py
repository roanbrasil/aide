import pathlib
import re

from llm import complete

KNOWLEDGE = pathlib.Path(__file__).parent.parent / "knowledge"


def terms(text: str) -> set:
    # crude stemming so "refund" matches "refunds"
    return {word.rstrip("s") for word in re.findall(r"\w{4,}", text.lower())}


@aide.node(id="retrieve", kind="memory", label="Retrieve", x=60, y=100)
def retrieve(state: dict) -> dict:
    words = terms(state.get("question", ""))
    scored = sorted(((len(words & terms(p.read_text())), p) for p in KNOWLEDGE.glob("*.md")), reverse=True)
    return {**state, "sources": [p.name for score, p in scored[:3] if score]}


@aide.node(id="answer", kind="model", label="Answer", model="local", x=330, y=100)
def answer(state: dict) -> dict:
    if not state["sources"]:
        return {**state, "answer": "I found nothing about that in the documents.", "status": "ok"}
    context = "\n\n".join((KNOWLEDGE / name).read_text() for name in state["sources"])
    reply = complete([{"role": "system", "content": "Answer only from this context:\n" + context},
                      {"role": "user", "content": state.get("question", "")}])
    return {**state, "answer": reply, "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("retrieve", "answer")

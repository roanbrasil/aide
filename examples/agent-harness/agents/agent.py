from llm import complete
from tools import TOOLS, run_tool
import pathlib

SYSTEM = (pathlib.Path(__file__).parent.parent / "prompts" / "system.md").read_text()
MAX_STEPS = 4


@aide.node(id="plan", kind="memory", label="Load Context", x=60, y=100)
def plan(state: dict) -> dict:
    messages = [{"role": "system", "content": SYSTEM + "\nTools: " + ", ".join(TOOLS)},
                {"role": "user", "content": state.get("question", "")}]
    return {**state, "messages": messages}


@aide.node(id="loop", kind="tool", label="Tool Loop", tool="workspace_tools", x=330, y=100)
def loop(state: dict) -> dict:
    messages = state["messages"]
    answer = ""
    for _ in range(MAX_STEPS):
        answer = complete(messages)
        if not answer.startswith("TOOL "):
            break
        parts = answer.split(maxsplit=2)
        result = run_tool(parts[1], parts[2] if len(parts) > 2 else "")
        messages += [{"role": "assistant", "content": answer}, {"role": "user", "content": "RESULT " + result}]
    return {**state, "messages": messages, "answer": answer}


@aide.node(id="respond", kind="model", label="Respond", model="local", x=600, y=100)
def respond(state: dict) -> dict:
    return {"question": state.get("question"), "answer": state.get("answer"), "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("plan", "loop")
agent.connect("loop", "respond")

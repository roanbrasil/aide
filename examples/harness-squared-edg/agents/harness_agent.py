"""HarnessMM + Harness^2 Reference Agent — synced with AIDE Visual Canvas.

Demonstrates both papers locally with zero paid API calls:
- HarnessMM: Guarded Decision Reuse (GDR) & Certified Callback Substitution (CCS)
  over an Executable Decision Graph (EDG) to skip redundant post-tool LLM calls.
- Harness^2: Propose-Probe-Compose metadata ledger tracking which harness
  components (prompts, skills, policies) produced the observed result.
"""

CERTIFIED_EDG_RULES = {
    ("ok", "low", True): {
        "certificate": "CCS-OK-LOW-TESTS-PASS",
        "next_action": "auto_resolve",
        "summary": "Certified callback substitution: tool succeeded, low risk, tests green.",
    },
    ("ok", "medium", True): {
        "certificate": "CCS-OK-MED-TESTS-PASS",
        "next_action": "queue_review",
        "summary": "Certified callback substitution: tool succeeded, medium risk, queued for human review.",
    },
}


@aide.node(id="triage", kind="router", label="Triage & Context", x=60, y=100)
def triage(state: dict) -> dict:
    """Normalize incoming task context and declare active harness version."""
    risk = str(state.get("risk_level", "medium")).lower()
    if risk not in ("low", "medium", "high"):
        risk = "high"
    return {
        **state,
        "risk_level": risk,
        "harness_version": state.get("harness_version", "h2-v1"),
    }


@aide.node(id="call_tool", kind="tool", label="Tool Lookup", tool="ticket_lookup", x=290, y=100)
def call_tool(state: dict) -> dict:
    """Simulate deterministic tool execution result passed into the EDG guard."""
    tool_status = str(state.get("tool_status", "ok")).lower()
    tests_passed = bool(state.get("tests_passed", False))
    return {
        **state,
        "tool_status": tool_status,
        "tests_passed": tests_passed,
    }


@aide.node(id="edg_guard", kind="condition", label="HarnessMM GDR Guard", x=520, y=100)
def edg_guard(state: dict) -> dict:
    """Check certified Executable Decision Graph guards before calling a model."""
    key = (state.get("tool_status"), state.get("risk_level"), state.get("tests_passed"))
    rule = CERTIFIED_EDG_RULES.get(key)
    if rule is not None:
        return {
            **state,
            "reuse_hit": True,
            "edg_certificate": rule["certificate"],
            "next_action": rule["next_action"],
            "llm_calls_saved": 1,
            "llm_calls_used": 0,
            "fallback_reason": "",
            "summary": rule["summary"],
        }

    # Fail closed to the reasoning path on any guard miss
    reasons = []
    if state.get("tool_status") != "ok":
        reasons.append(f"tool_status={state.get('tool_status')}")
    if state.get("risk_level") == "high":
        reasons.append("risk_level=high")
    if not state.get("tests_passed"):
        reasons.append("tests_failed")
    reason = ",".join(reasons) or "uncertified_state"
    return {
        **state,
        "reuse_hit": False,
        "edg_certificate": "",
        "next_action": "fallback_reasoning",
        "llm_calls_saved": 0,
        "llm_calls_used": 1,
        "fallback_reason": reason,
        "summary": f"Guard miss ({reason}); falling back to full model reasoning and human review.",
    }


@aide.node(id="compose_ledger", kind="model", label="Harness^2 Compose", model="local-coder", x=760, y=100)
def compose_ledger(state: dict) -> dict:
    """Emit final status and auditable token/call ledger for AIDE Studio."""
    status = "ready_for_review" if state.get("reuse_hit") else "needs_human_review"
    ledger = {
        "harness_version": state.get("harness_version", "h2-v1"),
        "reuse_hit": bool(state.get("reuse_hit")),
        "llm_calls_used": int(state.get("llm_calls_used", 0)),
        "llm_calls_saved": int(state.get("llm_calls_saved", 0)),
        "edg_certificate": state.get("edg_certificate", ""),
    }
    return {
        **state,
        "status": status,
        "ledger": ledger,
    }


# --- AIDE Graph Edges ---
agent.connect("triage", "call_tool")
agent.connect("call_tool", "edg_guard")
agent.connect("edg_guard", "compose_ledger")

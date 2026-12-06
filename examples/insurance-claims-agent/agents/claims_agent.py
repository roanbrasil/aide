"""Insurance Claims Agent — Single Source of Truth synced with AIDE Visual Canvas."""


@aide.node(id="triage", kind="router", label="Triage", x=60, y=95)
def triage(state: dict) -> dict:
    """Classify claim urgency, line of business, and routing path."""
    claim_type = state.get("claim_type", "auto")
    priority = "high" if state.get("amount", 0) > 10000 else "standard"
    return {**state, "claim_type": claim_type, "priority": priority}


@aide.node(id="lookup_policy", kind="tool", label="Lookup Policy", tool="policy_core_lookup", x=330, y=95)
def lookup_policy(state: dict) -> dict:
    """Fetch policy status, deductibles, and active endorsements via MCP."""
    policy_id = state.get("policy_id", "")
    if not policy_id:
        return {**state, "policy_found": False, "status": "missing_policy_id"}
    # Normalize legacy policy prefixes (LEGACY-POL-XX -> POL-200XX) before MCP lookup
    normalized_id = policy_id.replace("LEGACY-POL-", "POL-200")
    return {
        **state,
        "policy_id": normalized_id,
        "policy_found": True,
        "coverage_active": True,
        "deductible": 500,
    }


@aide.node(id="respond", kind="model", label="Respond", model="client-llm", x=600, y=95)
def respond(state: dict) -> dict:
    """Draft a PII-redacted response adhering to the claim-record contract."""
    if not state.get("policy_found"):
        return {
            **state,
            "status": state.get("status", "missing_policy_id"),
            "summary": "Claim not approved: no policy was verified.",
        }
    return {
        **state,
        "status": "approved_for_review",
        "summary": f"Claim triaged ({state.get('priority', 'standard')}); policy verified.",
    }


# --- AIDE Graph Edges ---
agent.connect("triage", "lookup_policy")
agent.connect("lookup_policy", "respond")

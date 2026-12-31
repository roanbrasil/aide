# Skill: EDG Governance & Certified Callback Substitution

Use this skill when inspecting or updating `CERTIFIED_EDG_RULES` in `agents/harness_agent.py`:

- **Never** add a rule for `risk_level == "high"` without an explicit human approval gate.
- **Always** keep at least one regression test case for every guard hit AND every guard miss in `evals/datasets/edg-cases.jsonl`.
- Measure token/call savings strictly from the execution ledger (`llm_calls_saved / (llm_calls_used + llm_calls_saved)`), never from estimates.

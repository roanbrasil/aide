# Complete Agent Harness: AIDE + HarnessMM + Harness²

This guide pairs with the Medium article [**Build a Complete Agent Harness, Interface Included — AIDE, HarnessMM, and Harness²**](https://medium.com/@roanmonteiro/build-a-complete-agent-harness-interface-included-aide-harnessmm-and-harness%C2%B2-4e36a429c1e9) by Roan Brasil Monteiro and documents the runnable sample at [`examples/harness-squared-edg/`](https://github.com/roanbrasil/aide/tree/main/examples/harness-squared-edg).

## Why combine all three layers?

| Layer | Core Idea | Where it lives in AIDE |
| --- | --- | --- |
| **HarnessMM** | *Guarded Decision Reuse (GDR)* & *Certified Callback Substitution (CCS)* over an Executable Decision Graph to skip redundant post-tool LLM calls | `agents/harness_agent.py` (`edg_guard`), real `llm_calls_used` vs `llm_calls_saved` ledger |
| **Harness²** | *Propose–Probe–Compose* loop optimizing versioned harness artifacts (prompts, skills, policies, guards) without leaking unverified edits | `prompts/system.md`, `skills/edg-governance.md`, `flows/propose-probe-compose.yaml` |
| **Interface Included** | Visual canvas, BPMN Process Studio, **Agentic Software Factory** control tower, and fail-closed gates | `aide studio`, `processes/harness-mm-squared.bpmn`, `board.yaml`, `deploy/client-vpc.yaml` |

## Architecture

```mermaid
flowchart LR
  Start(("Task Request")) --> Triage["Triage & Context"]
  Triage --> Tool["Tool Lookup (ticket_lookup)"]
  Tool --> Guard{"HarnessMM GDR Guard"}
  Guard -->|"certified hit (0 LLM call)"| Reuse["CCS Callback (llm_calls_saved=1)"]
  Guard -->|"miss / high risk / test fail"| Fallback["Fallback Reasoning (llm_calls_used=1)"]
  Reuse --> Ledger["Harness² Compose & Ledger"]
  Fallback --> Review[/"Human Review Gate (HITL)"/]
  Review --> Ledger
  Ledger --> Done(("Auditable Output"))
```

## Run it in 30 seconds (no API keys required)

```bash
# 1. Validate schemas, policies, and Python AST security scan
aide validate --project examples/harness-squared-edg
aide policy check --project examples/harness-squared-edg
aide scan --project examples/harness-squared-edg

# 2. Execute a certified GDR hit (0 LLM calls) vs a high-risk guard miss (fail-closed)
aide agent run --project examples/harness-squared-edg \
  --input '{"task":"fix typo","risk_level":"low","tool_status":"ok","tests_passed":true}'

aide agent run --project examples/harness-squared-edg \
  --input '{"task":"rotate prod keys","risk_level":"high","tool_status":"ok","tests_passed":true}'

# 3. Run the 6-case regression suite (hits + misses + PII + latency budget)
aide eval run --suite edg-regression --project examples/harness-squared-edg

# 4. Measure real HarnessMM GDR / CCS call savings over the 6-case dataset
python3 examples/harness-squared-edg/scripts/benchmark_gdr.py

# 5. Inspect BPMN, simulate dry-run tokens, or export all 13 artifacts in one bundle
aide bpmn lint processes/harness-mm-squared.bpmn --project examples/harness-squared-edg
aide bpmn simulate processes/harness-mm-squared.bpmn --project examples/harness-squared-edg
aide bpmn bundle processes/harness-mm-squared.bpmn --out /tmp/h2-bundle --project examples/harness-squared-edg

# 6. Open the Agentic Software Factory control tower & Studio UI
aide factory status --project examples/harness-squared-edg
aide studio --project examples/harness-squared-edg
```

## Fail-Closed Guarantees in AIDE v1.0.0

Optimization is only safe when the harness refuses to cut corners:

- **Security scan fails closed (`#327`)**: `aide scan` lists unanalyzed `.py` / `.ipynb` code cells (`missing_interpreter`, `timeout`, `syntax_error`, `execution_error`) and fails instead of reporting clean.
- **Deploy gates reject dirty working trees (`#324`)**: `aide deploy pack` blocks approved releases if bundle-relevant files differ from the approved commit SHA (or SHA-256 content digest outside Git).
- **Eval gates enforce unrounded stricter thresholds (`#315`, `#317`, `#329`)**: empty datasets and blank/duplicate JSONL case IDs are rejected, raw `passed / total` counts are never rounded up, and the stricter of suite/deploy thresholds wins.
- **Lazy flow plugin dispatch (`#325`)**: handlers behind human approvals or untaken branches never run before their node is reached.
- **Honest scheduler reporting (`#326`)**: `aide schedule run-now` reports `ok: false` and exits nonzero on failed agents/flows, and distinguishes `waiting_approval`.

## Real vs. Live-Model Matrix

| Capability | In `examples/harness-squared-edg` |
| --- | --- |
| Schema validation, policy checks, AST security scan | Real & deterministic (offline) |
| GDR/CCS decision graph & call-savings ledger | Real Python execution (offline) |
| 6-case eval regression suite (`edg-regression`) | Real agent execution (offline) |
| BPMN lint, Mermaid, Runbook, Token Simulation, 9 codegen targets | Real & deterministic (offline) |
| Factory Control Tower (`4/4` gates, context meter, activity feed) | Real local telemetry |
| Fallback LLM reasoning / automated Harness² rewriting | Requires live model (local Ollama `qwen2.5-coder:7b` configured) |

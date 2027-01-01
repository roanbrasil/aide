# harness-squared-edg

Companion sample for the Medium article [**Build a Complete Agent Harness, Interface Included — AIDE, HarnessMM, and Harness²**](https://medium.com/@roanmonteiro/build-a-complete-agent-harness-interface-included-aide-harnessmm-and-harness%C2%B2-4e36a429c1e9) by Roan Brasil Monteiro.

It combines **three layers** inside one self-contained, closed-network AIDE project:

1. **HarnessMM** — *Guarded Decision Reuse (GDR)* and *Certified Callback Substitution (CCS)* over an Executable Decision Graph (`edg_guard` in `agents/harness_agent.py`): skips redundant post-tool LLM calls when deterministic guards pass, and **fails closed** to reasoning + human review on any guard miss.
2. **Harness²** — *Propose–Probe–Compose* loop (`flows/propose-probe-compose.yaml`, `prompts/system.md`, `skills/edg-governance.md`): treats prompts, skills, policies, and guard predicates as versioned harness artifacts promoted only after passing evals and human sign-off.
3. **Interface Included (AIDE v1.0.0)** — Visual canvas, **Process Studio** (`processes/harness-mm-squared.bpmn`), **Agentic Software Factory** control tower (`board.yaml` → **Factory** tab), policy/security checks, eval ledger, and gated release packaging.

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

## Run it locally (zero paid API keys required)

```bash
# 1. Validate schemas, policies, and graph parity
aide validate --project examples/harness-squared-edg
aide policy check --project examples/harness-squared-edg
aide graph inspect --project examples/harness-squared-edg

# 2. Run the real Python agent on a GDR hit and a guard miss
aide agent run --project examples/harness-squared-edg --input '{"task":"fix typo","risk_level":"low","tool_status":"ok","tests_passed":true}'
aide agent run --project examples/harness-squared-edg --input '{"task":"rotate prod keys","risk_level":"high","tool_status":"ok","tests_passed":true}'

# 3. Run the 6-case regression suite (hits + misses + PII + latency)
aide eval run --suite edg-regression --project examples/harness-squared-edg

# 4. Measure real HarnessMM GDR / CCS call savings over the 6-case dataset
python3 scripts/benchmark_gdr.py

# 5. Inspect BPMN, simulate dry-run tokens, or export all 13 artifacts in one bundle
aide bpmn lint processes/harness-mm-squared.bpmn --project examples/harness-squared-edg
aide bpmn simulate processes/harness-mm-squared.bpmn --project examples/harness-squared-edg
aide bpmn bundle processes/harness-mm-squared.bpmn --out /tmp/h2-bundle --project examples/harness-squared-edg

# 6. Check the Agentic Software Factory control tower & launch Studio
aide factory status --project examples/harness-squared-edg
aide studio --project examples/harness-squared-edg
```

## What is real vs. what requires a live model

| Layer | Status in this sample |
| --- | --- |
| Schema validation, policy engine, AST security scan | **Real & deterministic** |
| Tool lookup + HarnessMM GDR/CCS decision graph & call ledger | **Real Python execution (offline)** |
| 6-case eval regression suite (`edg-regression`) | **Real agent execution (offline)** |
| BPMN lint, Mermaid, Runbook, Token Simulation, Codegen (9 targets) | **Real & deterministic** |
| Factory Control Tower (`board.yaml` + Git + 4/4 proof gates) | **Real local telemetry** |
| Fallback LLM reasoning / automated Harness² rewrites | **Requires a live model** (Ollama `qwen2.5-coder:7b` configured locally) |

## Layout

| Path | Role |
| --- | --- |
| `aide.yaml` | Project manifest (closed network, local Ollama model, MCP tools) |
| `agents/harness_agent.py` | `@aide.node` graph synced with Canvas (`triage → call_tool → edg_guard → compose_ledger`) |
| `evals/edg-regression.yaml` & `evals/datasets/edg-cases.jsonl` | 6 deterministic GDR hit & guard-miss regression cases |
| `policies/default.yaml` | PII guard, tool allowlist, eval coverage, closed network |
| `flows/propose-probe-compose.yaml` | Harness² Propose–Probe–Compose automation flow |
| `processes/harness-mm-squared.bpmn` | Editable BPMN 2.0 process (`urn:aide:bpmn:v1`) |
| `prompts/system.md` & `skills/edg-governance.md` | Editable harness components targeted by Harness² |
| `board.yaml` | Tasks displayed in AIDE **Factory** control tower |
| `deploy/client-vpc.yaml` | Release target requiring policies, evals (100%), and human approval |

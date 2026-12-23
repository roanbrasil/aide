---
name: aide-operate
description: Inspect AIDE ops scorecard, hooks offline outbox, and environment health.
---
# AIDE Operate (Read-Only)
1. Run `aide ops-scorecard --json` to review MLOps/LLMOps/AIOps posture.
2. Run `aide hooks outbox --json` to inspect queued offline connector actions.
3. Run `aide doctor --json` to verify local toolchains (Node, Python, Rust).

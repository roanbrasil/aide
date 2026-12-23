---
name: aide-evaluate
description: Run AIDE eval suites, diff runs, check baselines, and inspect failing traces.
---
# AIDE Evaluate
1. Execute `aide eval run --json` (do NOT pass `--simulate` for release evidence).
2. Compare against baseline: `aide eval baseline check --format markdown`.
3. Export CI reports: `aide eval report --format junit|sarif|markdown`.

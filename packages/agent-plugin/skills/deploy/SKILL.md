---
name: aide-deploy
description: Check release readiness and prepare air-gap bundles (requires explicit human approval).
---
# AIDE Deploy (Human Approval Required)
1. **Never** run `aide deploy approve` or `aide deploy pack --force` autonomously.
2. Run `aide coworker run --json` to gather readiness findings for human review.
3. After human sign-off, verify generated bundles with `aide deploy verify --bundle <dir>`.

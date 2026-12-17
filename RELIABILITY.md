# Require explicit human decisions and action executors in flows

## Operation

Use `aide flow run claim-escalation --project examples/insurance-claims-agent --payload '{"failed":2}' --simulate --json` for an offline run. Studio accepts `simulate: true` on POST `/api/flow/run`. Simulated actions record `simulatedAction`. The built-in log action persists its label and timestamp in the local trace.

For real integrations supply `runFlow(project, id, payload, { execute, approve })`. Both callbacks are synchronous. Return an object from execute. An approval must come from a trusted reviewer and return `{ approved: true, approver: reviewerId }`. Never derive the decision from input payload fields.

## Verification

```sh
npm ci && npm run build && npm test
```

The targeted local suites passed 212 tests.

## Recovery and scope

Missing executors fail closed. A rejected gate terminates the run. Install the appropriate adapters before enabling automation. Jira, Slack and persistent approval queues are not configured here. Review trace files for sensitive inputs before sharing them.

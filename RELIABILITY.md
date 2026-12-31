# Require explicit human decisions and action executors in flows

## Operation

Use `aide flow run claim-escalation --project examples/insurance-claims-agent --payload '{"failed":2}' --simulate --json` for an offline run. Studio accepts `simulate: true` on POST `/api/flow/run`. Simulated actions record `simulatedAction`. The built-in log action persists its label and timestamp in the local trace.

For real integrations supply `runFlow(project, id, payload, { execute, approve })`. Both callbacks are synchronous. Return an object from execute. An approval must come from a trusted reviewer and return `{ approved: true, approver: reviewerId }`. Never derive the decision from input payload fields.

## Review and resume

The CLI and Studio API pause on a human approval. A waiting run returns
`waiting_approval` and an approval ID. The CLI exits with code 2 for waiting,
1 for failure and 0 for completion. The Studio API returns HTTP 202 while waiting.

```sh
aide approvals list --json
aide approvals approve <approvalId> --reviewer <name>
aide flow resume <approvalId>
aide flow explain <runId>
```

Use `reject` instead of `approve` to deny an action. Resume records the denial
as a failed step. Only an approved decision advances a gate. Use the new
approval ID if another gate is reached. Each resume checks a SHA-256 digest stored with the
review. It covers the flow, queued inputs, trace, simulation flag, timeout,
manifest (including tool definitions), policies, contracts, hooks and graphs.
Changed definitions and older checkpoints without a digest require fresh review.
Check earlier side effects before restarting. The digest assumes trusted local
storage. Version external executors in the manifest when their behavior changes.

Set `approvalTimeoutMs: 60000` in the SDK runtime to give each queued gate
one minute from creation. An approved gate must also resume before its deadline.
Omitting this option retains the default without expiration.

In Studio, open **Guard** and use **Approvals** to approve or reject a request, then
select **Resume flow**. For the API, use GET `/api/approvals`, POST `/api/approvals/decide` with
`{"id":"<approvalId>","decision":"approved","reviewer":"<name>"}`, then POST
`/api/flow/resume` with `{"approvalId":"<approvalId>"}`. In the SDK opt into
`queueApprovals: true` and supply the executor again to
`resumeFlow(project, approvalId, execute)`. Other callers retain immediate
approval behavior. The local reviewer name is a label. Restrict access to
trusted users and enforce reviewer identity in the hosting application.

## Diagnosis

`aide flow explain <runId>` works offline. Add `--model <id>` to request
optional advice from a configured model. The prompt includes a fixed category,
a local hint, the step position and total count. It excludes raw inputs,
outputs, labels and error text. Model advice cannot execute actions or approve
a run. A failed model call falls back to the local diagnosis.

## Recovery and scope

Protect the local project directory. Traces in `.aide/runs` and snapshots in
`.aide/flow-checkpoints` can contain sensitive data. Only use trusted snapshots.
A resume claims the snapshot by renaming it before invoking the executor.
A crash may leave a .running file. Reconcile external effects before any
manual recovery. Use idempotency keys for external actions. Concurrent queue
writers fail on lock contention. Retry after the active writer finishes.
If a crash leaves approvals.json.lock, verify no writer is running before
removing that lock. Do not discard a corrupt approval history.

Only local logging is built in. Configure external executors in the SDK.
There is no automatic connection to Jira or Slack.

## Verification

```sh
npm ci && npm run build && npm test
node --test packages/core/test/flow-resume.test.mjs
```

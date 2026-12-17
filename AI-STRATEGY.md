# AI priorities for AIDE

The following priorities guide future changes. They do not assert that each capability has shipped.

| Priority | First use case |
| --- | --- |
| AI-Enhanced | Explain a failed flow using its trace. |
| AI-Native | Propose a repair in an isolated worktree and require review before applying it. |
| AI-Frontier | Replay alternative repair plans against historical failures. |

## Decisions for each change

Start from a reproducible baseline. Describe what remains under user control and
which inputs may leave the deployment. Keep provider adapters replaceable and
avoid requiring another portfolio product. Preserve a local test path.

Never infer approval from a payload or model response. Keep manual editing available.

## Evaluation and release

Track successful repairs, regressions and review time. Record model revision, dataset version,
latency and cost per completed task. Choose acceptance limits before evaluation.
Test missing providers, malformed responses and denied permissions.
Run frontier experiments only by explicit opt-in, with external effects disabled.
Document regressions and the rollback procedure before enabling a new default.

# Ayllu mission operations in AIDE

Status: proposed requirements for Studio. The current [project settings](../gallery.md) configure MCP. The workflows below are acceptance criteria for a future release.

## Start or resume a mission

1. Select a trusted checkout, broker, room, thread and candidate commit. Show the active branch, full SHA, snapshot and local changes beside the monitored candidate. If they differ, offer a separate worktree at the selected SHA. Preserve existing files.
2. Test each client's tool discovery, inbox and goal status separately. Distinguish session approval, provider authentication, broker availability and stale evidence. Open the native permission dialog when allowed. Preserve managed policy. Never expose credentials.
3. Offer **Resume session** and **Hand off**. Preview the old session's last cursor, ticket, current worktree, patch reference, tests and next action. Require receipt before retiring the old session. Prevent two editors from owning the same ticket. Never discard edits.
4. Provide **Start**, **Stop**, **Restart failed component** and **View logs**. Distinguish a manually launched Guardian from the user service. Detect locks before starting another process. Check health after startup, including a fresh heartbeat. Show persistence across logout and restart accurately.

## Coordinate ongoing work

- Show separate timestamps for transport connectivity, worker heartbeat and meaningful progress. Display assigned task, owner, lease, requested peer, pending question and response deadline. Highlight expired leases and unanswered requests. A responsive connector cannot establish that the model is working.
- Show Qwen's suggested next step, reason, selected model, token use and delivery state. If Qwen is unavailable, retain deterministic monitoring. Limit repeated reminders and show the fallback reason. Do not let model text become a shell command.
- Offer an operator-reviewed execution plan with the base SHA, scoped file, tests, timeout and allowed providers. Preview the worktree diff and check results. Route a successful draft to a different reviewer. Require integration and fresh checks before accepting a roadmap item.
- Keep development available while release is blocked. Show the next actionable item and a separate list of release conditions. Require three independent reviews and explicit approvals on the same clean candidate. Never convert a summary or heartbeat into a vote. Store only the reference to private maintainer approval.

## Release acceptance

Test loss of MCP approval, provider failure, duplicate sessions, stale heartbeat, missed reply, coordinator restart, a changed candidate during testing and rejection by one reviewer. Verify that no recovery creates duplicate work, loses evidence or silently approves release. Update the English walkthrough with current screenshots of each affected workspace before shipping.

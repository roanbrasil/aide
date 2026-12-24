# Agent Live Studio

Open **Run → Agent Live Studio** in a loopback Studio session. The command
palette also lists Agent Live Studio. The panel runs a linear sequence of
one to six tasks, separate from the BPMN editor.

![Reviewing a local model response before handoff](assets/live-studio.png)

The run is drawn as a flow graph: one node per step and one edge per handoff. A node shows
its state (pending, running, review output, needs approval, completed, failed or cancelled),
its tool calls and output tokens. A dashed edge with a moving dot means the output is going
into the next step; a dotted amber edge means the output is held until you approve it. Select
a node to read its task and output. The screenshot above is a real two-step run with a local
model, stopped at the review before the handoff.

## Run locally

1. Start Ollama on 127.0.0.1:11434 with a locally installed generation model.
2. From the repository root run `npm ci`, `npm run build` and `npm run studio`.
   Open the printed session URL. Keep that URL private.
3. Choose Ollama and replace the sample model name with an installed model.
   Try “Reply with one word indicating readiness”. Add another step with
   “Confirm receipt with a single word”. Start the run.
4. Inspect the answer and the next task. Click **Send output** to pass
   the previous answer to the selected provider, or cancel. Check factual
   claims before sharing. Agents may make mistakes or follow instructions
   embedded in a previous response.
5. Select a step to inspect its task and output. Closing the panel leaves
   the run active. Reopen it to check progress. Clear & edit discards the
   server snapshot and keeps the tasks in the form for editing.

## CLI providers

On a trusted machine, install and authenticate the provider CLI under the
Studio user first. Start with `AIDE_LIVE_CLI=1 npm run studio` to expose
Codex and Antigravity. Blank model fields use CLI defaults. Enabling these
options allows anyone with the session token to run the CLIs under that
account. Providers may retain data, call tools and charge for usage.

Codex runs through `codex app-server` (JSON-RPC over stdio) with an ephemeral
thread, a read-only sandbox and the `on-request` approval policy. Text arrives as it is
written, tool calls appear on the flow graph, and each command or file change the agent
asks for stops the run until you approve or decline it in the panel. Cancelling sends
`turn/interrupt` and ends the process. Set `AIDE_LIVE_CODEX_TRANSPORT=exec` to use the
older `codex exec --json` path instead (read-only sandbox, user config ignored, no live
approvals). The app-server path reads your Codex configuration, which `exec` ignores,
so review it before enabling the CLIs. Antigravity
uses agy print mode with sandboxing and stream-json. The adapters supply
prompts on stdin and use fresh temporary working directories. These are
not isolated OS accounts. Use dedicated low-privilege credentials, review
local CLI settings and avoid secrets. Cancellation terminates the local
request or child and cannot undo remote actions. A CLI must support the
selected flags and event shapes. The automated CLI tests use fixtures.

## Session and export

A single in-memory run is shared by authorized tabs of one server. Each
step has a 120-second limit and a 32,768-character response cap. The UI
polls every 450 ms while running or waiting. Tool activity is summarized
without arguments and capped to keep the export bounded. Token counts
appear when reported. A handoff approval covers sharing the preceding
answer only. It grants no release approval.

**Export ANP snapshot** saves the current metadata prefix without prompts,
answers, tool arguments or credentials. In an independent checkout of
[AI Native Protocol](https://github.com/roanbrasil/ai-native-protocol/blob/main/docs/live.md)
run `cargo run --locked -- inspect-run < run.json` with the downloaded file.
The validator checks event ordering and transitions. It cannot verify the
quality of the response or the identity of the approver.

After building, run `node scripts/live-test.mjs` to check authorization,
approval races, truncated responses, cancellation and CLI event handling.

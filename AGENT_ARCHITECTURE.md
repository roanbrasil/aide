# AIDE Studio architecture

## Implemented locally

The Studio edits project files in a Git working tree. An agent graph describes agent behavior. An automation flow describes triggers, conditions and actions. Neither requires an external discovery service.

```mermaid
flowchart TD
    User[Developer] --> Studio[Studio]
    Studio --> Canvas[Graph editor and flow viewer]
    Studio --> Git[Git panel]
    Git --> Guard[Git operations and conflict checks]
    Guard --> Work[(Working tree and Git index)]
    Canvas --> Project[Project YAML and agent files]
    Project --> Graph[Run agent graph]
    Project --> Flow[Run or resume automation flow]
    Graph --> Debug[Build trace after execution]
    Project --> Eval[Evaluate release criteria]
    Eval -->|Pass| Bundle[Package deployment artifacts]
    Eval -->|Fail| Block[Block release]
```

Follow the [canvas](packages/studio/public/canvas.js), [flow engine](packages/core/src/flows/engine.ts), [debugger](packages/core/src/debug/debugger.ts) and [packager](packages/core/src/deploy/packager.ts). A deployment bundle alone provides no evidence of a running service.

## Resolving a local Git conflict

```mermaid
sequenceDiagram
    actor Developer
    participant Panel as Studio Git
    participant Handler as Conflict handler
    participant Git as Local repository
    Developer->>Panel: Open a conflicted file
    Panel->>Handler: Load supported text conflict
    Handler->>Git: Read index stages and working file
    Handler-->>Panel: Base and both sides when available
    Developer->>Panel: Edit combined result
    Panel->>Handler: Save and stage
    alt Working file changed or markers remain
        Handler-->>Panel: Reject and request review
    else Supported resolution
        Handler->>Git: Write and stage
        Handler-->>Panel: Refresh status
    end
```

See the [Git panel](packages/studio/public/git.js), [operation guards](packages/studio/src/git.ts) and [conflict handler](packages/studio/src/git-conflict.ts). Resolve unsupported binary and deletion conflicts with external Git. Local BPMN tests are described below. Live remote breakpoints remain a design proposal.

## Proposed interoperability

Every dotted arrow below represents future integration. Each role can use another implementation. No connection in this diagram is required to run the local features above.

```mermaid
flowchart TD
    Studio[AIDE or another process editor] -.->|Versioned process| Executor[Independent process executor]
    Executor -.->|Capability and constraints| Selector[AyniMesh or another selector]
    Selector -.->|Eligible offer or no match| Executor
    Executor -.->|Recheck policy and reserve budget| Agreement[Durable agreement]
    Agreement -.->|Authorized A2A request| Runtime[Sinew or another agent runtime]
    Runtime -.->|Task status and evidence| Executor
    Runtime -.->|Optional events| Stream[Chaski or another broker]
    Stream -.->|Redacted progress| Studio
```

For a code review, the executor would send capability requirements before sharing a diff. A no-match response stops automatic dispatch. After approval, a stable agreement ID would bind authorization, the execution attempt and the result. Reconcile uncertain outcomes before retrying. Check protocol versions explicitly and keep credentials and raw documents out of progress events.

## BPMN process editor

In Studio choose **File → BPMN process…**. Accept the default path to load
[the claim review example](examples/insurance-claims-agent/processes/review.bpmn)
in the insurance project, or enter a new project-relative path. Click a
`.bpmn` file in the project tree to reopen its diagram. Use **Open** in its
context menu to inspect XML. Save pending XML edits before modeling.

```mermaid
flowchart TD
    Menu[File menu or project tree] --> Frame[Process editor]
    Frame -->|Read with session token| Files[Studio project file API]
    Files -->|Existing XML| Modeler[Local bpmn-js modeler]
    Files -->|Missing file| Start[Start event]
    Start --> Modeler
    Project[Manifest agent IDs] --> Inspector[Service task inspector]
    Inspector -->|aide:agentRef| Modeler
    Modeler -->|Check paths| Check[Structural review only]
    Modeler -->|Save XML and original contents| Compare{File unchanged?}
    Compare -->|No| Conflict[Keep disk file and report conflict]
    Compare -->|Yes| Write[Project XML and diagram layout]
```

Drag a task onto the canvas, select it, choose **Convert to agent task** and
select a project agent. Connect the shapes using the arrow on a selected
element. Save with **Save BPMN** or Ctrl/Cmd+S inside the editor. Studio
stores BPMN 2.0 XML with layout and the service task attribute
`aide:agentRef` in namespace `urn:aide:bpmn:v1`. Agent definitions remain in
the project manifest. Saved diagrams can be reviewed and committed through Git.
The server compares the original file contents before writing and snapshots
existing files through local history. This check does not lock out other writers.

**Check paths** lists nodes in dependency order across all branches. It checks
one acyclic process with one plain start, plain ends, user tasks, bound service
tasks and exclusive gateways. It rejects missing connections, unknown agent
IDs and unsupported node types. A draft may still be saved. Import warnings
disable saving. Check XML diffs before committing diagrams from other tools.

This check does not evaluate conditions, simulate human approvals, call
models or deploy agents. Existing automation runs use the separate YAML flow
engine. The editor uses the locally packaged [bpmn-js](https://bpmn.io/toolkit/bpmn-js/)
modeler and retains its watermark and license.

## Interactive BPMN test runs

Open **File → BPMN process…** in the insurance project. Accept
`processes/review.bpmn` and click **Test process**. Review the project agent
IDs and enter this synthetic initial state.

```json
{"policy_id":"POL-20001","claim_type":"auto","amount":12500}
```

Enable **Pause before each agent**, click **Start run**, then **Run task**.
The Python example computes a high priority and returns
`approved_for_review` without a hosted model. Inspect **Current state** and
expand **Task trace** for graph steps and captured logs. Choose **Approve**
to continue, **Reject** to terminate or **Stop run** to stop scheduling work.
The approval is a local test decision by the operator of this Studio session.

```mermaid
sequenceDiagram
    actor Operator
    participant Editor as BPMN test panel
    participant API as Studio session
    participant Agent as Local agent graph
    Operator->>Editor: Review task bindings and start with JSON
    loop Until end, rejection, error or stop
        alt Bound service task
            opt Step mode
                Editor->>Operator: Pause before dispatch
                Operator->>Editor: Run task
            end
            Editor->>API: POST /api/agent/run with agent ID and state
            API->>Agent: Run saved handlers
            Agent-->>API: stderr chunks
            API-->>Editor: Live log frames
            Agent-->>API: Graph result and logs
            API-->>Editor: State or failure
        else Human task
            Operator->>Editor: Approve or reject
        else Exclusive split
            Operator->>Editor: Choose one outgoing path
        end
    end
    Editor-->>Operator: Terminal status and trace
```

- [Preparation](packages/studio/public/process-run.js) checks all branches and
  snapshots the current drawing, including unsaved edits. The browser holds
  execution state. The Studio server loads saved project code at each call.
  Use a trusted, stable working tree. The local runner can have real external
  effects and incur charges. The diagram's deployment flag does not isolate code.
- One token follows one path. Exclusive splits require an explicit selection.
  Conditional expressions, loops and parallel execution are unsupported.
  The operator chooses even when an outgoing edge is marked as the default.
  Service tasks pass the entire returned JSON object to the next step.
- The [panel](packages/studio/public/process-panel.js) highlights the current
  task before dispatch. Agent logs stream during the task. Graph steps arrive at completion. Use
  synthetic data because trace details can include sensitive input or output.
  Returning to the editor clears the visible trace.
- A failed request halts the run. Stop waits for any active call. Neither
  action reverses earlier effects. By default, reloading loses progress and can leave a
  running agent on the server. Check external effects before starting over.
  There is no automatic retry, durable workflow or remote deployment.
- Run `npm run build && node scripts/process-test.mjs` to exercise structural
  checks, branch choice, state handoff, rejection, stop, guarded file writes
  and the local Python agent success and failure paths.

## Compare chat models inside a BPMN test

A service task can bind **either** a project agent or a comparison prompt.
A prompt task runs text inference without tools. A regular agent task still
executes its saved code once on the selected path. This separates model
evaluation from potentially irreversible actions.

1. Add chat models to the project's existing `models` list before opening
   the editor. These example names require a local Ollama server with both
   models already available. Substitute your own model names as needed.

   ```yaml
   models:
     - id: local-a
       provider: local
       model: aide-slm:latest
       temperature: 0
       maxTokens: 40
     - id: local-b
       provider: local
       model: qwen2.5-coder:0.5b
       temperature: 0
       maxTokens: 40
   ```

2. Select a service task in a test copy of the diagram. Enter
   `Return only the value of priority from this JSON.` under **Or compare
   model responses**. This replaces the agent binding. Saving the diagram
   records the instruction in `aide:prompt`. Keep secrets out of XML.
3. Choose **Test process**, select one to four models, provide
   `{"priority":"urgent"}` and click **Start run**. The same selected models
   apply to every comparison task reached during this run.
4. Review the destinations, prompt and current state. **Send to models**
   sends the entire current state, including earlier agent outputs, to
   each selected provider. Use only synthetic or approved data. Provider
   charges may apply. **Stop run** prevents subsequent calls after the
   current request returns.
5. Inspect each response, latency and reported input/output token counts.
   A dash means a count was zero or unavailable. Timing includes provider
   startup and transport. A single run cannot establish comparative quality
   or throughput. Choose **Use** for one successful response. Only its text
   and model ID enter `state.modelResults[taskId]`. All replies remain
   visible in the local trace until leaving the test.

```mermaid
sequenceDiagram
    actor User
    participant Panel as BPMN panel
    participant Studio as Studio API
    participant Provider as Configured provider
    User->>Panel: Confirm prompt and current JSON state
    loop One request per selected model
        Panel->>Studio: POST /api/process/model
        Studio->>Studio: Check session, model identity, endpoint and policy
        Studio->>Provider: Send same prompt and state without tools
        Provider-->>Studio: Text and optional usage
        Studio-->>Panel: Response and latency or failure
    end
    alt At least one response
        User->>Panel: Choose one result
        Panel->>Panel: Continue the process once
    else All calls failed
        Panel->>Panel: Halt without running the next task
    end
```

The server rejects model IDs that are missing or duplicated and detects changes
to provider, model name or endpoint since the editor opened. The existing
network policy applies. Prompts are limited to 4096 characters and serialized
input to 128000 bytes. Each request uses the project chat client and its
configured output token limit. No automatic provider fallback or retries.

## Recover a local BPMN test

Save the diagram, open **Test process**, enable **Keep local checkpoints**
and start the run. At a human review or branch, choose **Pause and save**.
Reopen the same file and choose **Test process → Resume run**. The panel
restores the JSON state, current node and selected model IDs. Choose the
pending action again. The trace belongs to the current session.

```mermaid
flowchart LR
    R[Ready] -->|Pause| P[Saved locally]
    P -->|Resume| R
    R -->|Before external call| D[Dispatching]
    D -->|Caller saves next step| R
    D -->|Interrupted| U[Outcome unknown]
    U -->|Check effects manually| C[Confirm discard]
    R -->|Finish| F[Clear checkpoint]
```

A revision check rejects competing writes. Only the caller that recorded
dispatch can advance that pending call. If its outcome is unknown, check
the agent, provider and downstream systems before discarding. Discarding
cannot undo an action. Starting over can repeat effects. Use idempotent
operations where possible. This local test runner offers no exactly-once
guarantee.

Changes to the diagram, aide.yaml or declared agent entry files block
advancement. Restore those versions to continue. Check dependencies,
environment variables and external model changes separately.

Each project and diagram has one slot under
`$XDG_DATA_HOME/aide/process-runs` (default `~/.local/share/aide/process-runs`).
State can include model answers. Files contain plaintext JSON limited to
2 MB with mode 0600. Use synthetic data and keep this directory private.
If a crash leaves a matching `.json.lock` directory, stop all Studio
sessions, reconcile external effects and inspect the JSON and pending
write before removing only the stale lock directory. Reopen the panel
to check the last committed step.

## Agentic Sandbox and live logs

In **Test process**, select **Agentic Sandbox · Docker** before starting.
The choice applies to agent tasks for this run and survives checkpoint
recovery. Host execution remains the default. Use trusted projects only.
Model comparisons still use Studio's configured providers outside Docker.

```mermaid
flowchart LR
    Panel[BPMN test] --> API[Authenticated agent run]
    API --> Mode{Sandbox enabled?}
    Mode -->|Yes| Stage[Copy runner and entry file]
    Stage --> Docker[Offline Docker container]
    Mode -->|No| Host[Host process]
    Docker --> Stream[Logs and final result]
    Host --> Stream
    Stream -->|NDJSON| Panel
```

Use a trusted local Linux Docker daemon and preinstall the matching image.
The runner never pulls an image or retries a Docker failure on the host.

```sh
docker pull python:3.12-slim
docker pull node:22.12.0-bookworm-slim
npm run build
node scripts/agent-sandbox-test.mjs
```

Each invocation receives JSON on stdin and a read-only copy of the entry
file and runner. Sibling imports and project dependencies are unavailable.
TypeScript uses the runner's limited fallback syntax support. The temporary
workspace is removed when the client exits normally. Check for leftover
aide-agent- containers and staging directories after a Studio crash.

The container runs as UID 65534 with all capabilities dropped. The image's
setpriv enables no-new-privileges before launching the interpreter. Network
mode is none. Limits are one CPU, 512 MiB, 64 processes, 32 MiB temporary
storage and a 30 second client timeout with best-effort container removal.
This mode shares the Docker host kernel. Keep secrets out of input and logs.

POST /api/agent/run accepts boolean sandbox and stream flags. Streaming sends
the first 20,000 characters of stderr as log frames and one result or error
frame. The final result retains the last 20,000 characters. Output above
four million UTF-16 code units stops the runner. A disconnect does not
cancel work. Check effects before retrying.

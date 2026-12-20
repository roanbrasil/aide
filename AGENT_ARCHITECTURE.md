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
  task before dispatch. Agent graph logs arrive when the task returns. Use
  synthetic data because trace details can include sensitive input or output.
  Returning to the editor clears the visible trace.
- A failed request halts the run. Stop waits for any active call. Neither
  action reverses earlier effects. Reloading loses progress and can leave a
  running agent on the server. Check external effects before starting over.
  There is no automatic retry, durable workflow or remote deployment.
- Run `npm run build && node scripts/process-test.mjs` to exercise structural
  checks, branch choice, state handoff, rejection, stop, guarded file writes
  and the local Python agent success and failure paths.

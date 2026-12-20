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

See the [Git panel](packages/studio/public/git.js), [operation guards](packages/studio/src/git.ts) and [conflict handler](packages/studio/src/git-conflict.ts). Resolve unsupported binary and deletion conflicts with external Git. BPMN execution and live remote breakpoints remain design proposals.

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

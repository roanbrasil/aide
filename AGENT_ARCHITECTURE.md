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

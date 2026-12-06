# rag-assistant

Created with the AIDE **rag** template.

Put your documents in `knowledge/`. Retrieval is keyword based, meant to be replaced by embeddings.

## Run it

```bash
aide validate                 # check every YAML file
aide agent run --input '{"question":"hello"}'
aide eval run --suite smoke   # eval results are simulated for now
aide policy check
aide deploy pack
aide studio                   # open the visual IDE
```

## Layout

| Folder | What goes there |
| --- | --- |
| `agents/` | Agent code. `@aide.node` functions are the blocks on the canvas |
| `evals/` | Suites (YAML) and datasets (JSONL) |
| `policies/` | Guardrails |
| `flows/` | Automation flows |
| `deploy/` | Release targets and gates |

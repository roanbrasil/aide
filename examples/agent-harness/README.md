# agent-harness

Created with the AIDE **harness** template.

A small agent loop: plan, call tools, answer. It calls the local model (Ollama by default).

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

---
id: python-agents
alwaysApply: false
globs:
  - "agents/**/*.py"
scope: project
description: Safety & determinism rules applied when editing Python agent handlers
---
- Every `@aide.node` handler must be pure with respect to state dict inputs (return `{**state, ...}`).
- Never call `subprocess(..., shell=True)`, `eval`, `exec`, or `pickle.loads` inside agent handlers.
- Keep all MCP tool calls inside the allowlist defined in `policies/pii-and-safety.yaml`.

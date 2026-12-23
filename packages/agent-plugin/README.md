# AIDE Agent Plugin (`v1.0.0`)

Drive **AIDE** directly from external coding agents (Claude Code, Codex, Gemini CLI, Antigravity).

## Safety Model
- **Read-only by default**: `AIDE_MCP_READONLY=true` lets agents validate projects, inspect graphs, run policies, execute evals, and read failing traces.
- **Explicit human approval required** for `deploy.approve`, `deploy.pack`, `hooks.trigger`, and external connector writes.

## Offline Installation
1. Build AIDE locally: `npm run build`
2. Register this directory in your coding agent's plugin/MCP configuration:
   - **MCP**: point to `packages/agent-plugin/.mcp.json`
   - **Skills**: load `packages/agent-plugin/skills/*/SKILL.md`
   - **Hooks**: enable `packages/agent-plugin/hooks/hooks.json`
3. Verify offline from any AIDE project directory:
   ```bash
   aide --version
   aide validate --json
   aide policy check --sarif
   ```

# Feature Status & Roadmap

This page states honestly what runs **for real**, what supports an **offline/opt-in simulation mode**, and what is **planned** in **AIDE v1.0.0**.

> New to AIDE? Start with the [Tutorials & CLI Guide](TUTORIALS.md) and the full [CLI & Studio API Reference](reference.md).

## Reality Matrix (v1.0.0)

| Area | Status | Notes |
| :--- | :--- | :--- |
| **Schema validation & cross-refs** (`aide validate`, `aide migrate`) | **Real** | Cached Ajv validation across `aide.yaml` and typed folders, line numbers, cross-ref checks, `apiVersion` migration. |
| **Policy & Guardrail Engine** (`aide policy check --sarif`) | **Real** | Whole-project scan (`agents/`, `datasets/`, `contracts/`, `configs/`, `prompts/`, `src/`, `lib/`), CPF/CNPJ/Luhn check-digit validation, safe regex, inline suppressions, `minCoverage`, SARIF 2.1.0 output. |
| **Eval Runner & Evaluators** (`aide eval run|diff|baseline|report`) | **Real** *(opt-in `--simulate`)* | Executes real Python/TS agent graphs. Evaluators include `json_contract` (Ajv), scoped `node`/`field`, value-only `contains`/`not_contains`/`regex`, `tool_args`, `trajectory`, `semantic_similarity`. `--simulate` is explicitly stamped and rejected by release gates. |
| **Deploy Gates & Air-Gap Bundle** (`aide deploy approve|pack|verify`) | **Real** | Human approval bound to Git commit SHA, policy + every eval suite gate, vendored `app/`, hardened non-root `Dockerfile`, Kubernetes probes/securityContext, Helm/Terraform/binary outputs, CycloneDX 1.5 SBOM, SHA-256 checksums, optional Ed25519 signature. |
| **Automation Flows** (`aide flow run|approve|resume`) | **Real** *(opt-in `--simulate`)* | Retries, `onError` edges with `lastError`/`failedNodeId`, real loop iteration over `items`, checkpointed human approval queue, and plugin/agent dispatch via `runFlowWithPlugins`. |
| **Hooks & Outbox** (`aide hooks trigger|outbox|install-git-hook`) | **Real** *(offline outbox)* | `when:` filters, deterministic SHA-256 ticket deduplication, real `aide.run_evals`, signed HMAC-SHA256 webhooks, and offline outbox queuing when `network.mode: closed` or `--dry-run`. |
| **Third-Party Plugins** (`aide plugin add|list|load`) | **Real** | Offline dynamic loading of local/package plugins declared in `aide.yaml` `plugins:`, supporting `custom:*` evaluators in `aide validate` and `aide eval run`. |
| **Notebooks** (`.ipynb` in Studio) | **Real** *(Python)* | Persistent Python kernel with `SIGINT` interrupt preserving state, sanitized `text/html`/DataFrame outputs, PNG figures, and cell reorder. Rust `evcxr` and Jupyter kernels are probed dynamically. |
| **Rust Engine** (`crates/aide-core`, `aide-cli`, `aide-studio`) | **Real** | Native CLI and HTTP/SSE Studio server with 9-project JSON parity verified by `scripts/parity.mjs`. |
| **VS Code Extension** (`packages/vscode-extension`) | **Real** | Self-contained bundled JSON schemas (`./schemas/`), inline policy diagnostics, Studio/Mission/Arena webviews, Test Explorer integration, and `.vsix` packaging script. |
| **Live Canvas, Terminal & Collaboration** | **Real** *(local)* | Local Studio server (`127.0.0.1`) with token auth, trust-gated terminal execution, SSE live streams, and CRDT/DVR session tooling. |
| **Daath AI Ecosystem** (`Ayllu`, `Chaski`, `ANP/1.0`) | **Real** *(local-first)* | Local-first ticket leases, receipt-gated handoffs, clean-SHA release gates, and optional remote federation endpoints. |
| **External Cloud Deploy & Managed Marketplaces** | **Planned** | Signed OS installers, auto-update, mobile native apps, and public Marketplace publishing. |

## Roadmap (Post-v1.0.0)

1. Signed macOS/Windows/Linux desktop installers with auto-update (`#82`) and full brand kit (`#87`).
2. Full multi-agent / multi-flow Studio UX polish (`#23`) and cross-OS CI coverage matrix (`#24`).
3. Optional Jupyter kernel & `evcxr` Rust notebook execution backends (`#48`).
4. Full Rust engine cutover (`#121`) retiring the TypeScript CLI core once feature parity reaches 100%.

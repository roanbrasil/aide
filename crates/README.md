# Rust engine (preview)

Stage 1 of moving the AIDE engine to Rust. The Node CLI remains the complete one.

| Ported | Not yet ported |
| --- | --- |
| Project loading, schema validation, policy checks, graph reading | Lint, templates, snippets, flows, evals, graph writing, deploy, toolchain, models, harness, notebooks |

```bash
cargo run -p aide-cli -- validate --project examples/insurance-claims-agent
cargo test
npm run build && cargo build && node scripts/parity.mjs   # both engines must agree
```

Known differences: the wording of schema validation messages, and custom policy patterns use the Rust regex
syntax (no look-around or back-references; an invalid pattern is reported as a diagnostic).

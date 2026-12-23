# AIDE Native Desktop Shell — Tauri 2 (Rust Stage 3, #120)

Lightweight native desktop shell (~12 MB binary, instant startup, minimal RAM) embedding `crates/aide-studio` directly in-process without Electron or Node.js.

## Prerequisites
- Rust toolchain (`rustup`, Cargo)
- Tauri 2 system libraries (Linux: `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`; macOS: Xcode CLT; Windows: WebView2)
- `cargo install tauri-cli --version "^2"`

## Development & Release Build
```bash
cd packages/tauri-desktop/src-tauri
cargo tauri dev
cargo tauri build
```

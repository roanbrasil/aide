#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use aide_studio::{start_studio_server, StudioConfig};
use std::path::PathBuf;
use tauri::{Manager, WebviewUrl};

fn main() {
    let project_dir = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(|| PathBuf::from("."));

    let mut cfg = StudioConfig::new(project_dir, 0);
    let public_candidate = PathBuf::from("../../studio/public");
    if public_candidate.is_dir() {
        cfg.public_dir = Some(public_candidate);
    }

    let handle = start_studio_server(cfg).expect("failed to start embedded aide-studio server");
    let studio_url = handle.url();

    tauri::Builder::default()
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main") {
                if let Ok(parsed) = studio_url.parse() {
                    let _ = win.navigate(parsed);
                }
            } else {
                let _ = tauri::WebviewWindowBuilder::new(
                    app,
                    "main",
                    WebviewUrl::External(studio_url.parse().expect("valid studio URL")),
                )
                .title("AIDE — Artificial Intelligent Development Environment")
                .inner_size(1440.0, 900.0)
                .build();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running AIDE Tauri 2 desktop shell");

    handle.shutdown();
}

use aide_studio::{start_studio_server, StudioConfig};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn http_get(addr: SocketAddr, path: &str, token: Option<&str>) -> (u16, String) {
    let mut stream = TcpStream::connect(addr).expect("connect to rust studio server");
    let auth_hdr = match token {
        Some(t) => format!("X-AIDE-Token: {t}\r\n"),
        None => String::new(),
    };
    let req = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\n{auth_hdr}Connection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).unwrap();
    let mut raw = String::new();
    stream.read_to_string(&mut raw).unwrap();
    let (head, body) = raw.split_once("\r\n\r\n").expect("http response separator");
    let status: u16 = head
        .lines()
        .next()
        .unwrap()
        .split_whitespace()
        .nth(1)
        .unwrap()
        .parse()
        .unwrap();
    (status, body.to_string())
}

#[test]
fn rust_studio_server_serves_health_api_auth_and_static_ui() {
    let root = repo_root();
    let mut cfg = StudioConfig::new(root.join("examples/insurance-claims-agent"), 0);
    cfg.public_dir = Some(root.join("packages/studio/public"));

    let handle = start_studio_server(cfg).expect("start rust studio server");
    let addr = handle.addr();
    let token = handle.token().expect("session token").to_string();

    // 1. /healthz works without auth
    let (st, body) = http_get(addr, "/healthz", None);
    assert_eq!(st, 200);
    let health: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(health["status"], "ok");
    assert_eq!(health["engine"], "rust-stage2");
    assert_eq!(health["version"], "1.0.0");

    // 2. /api/validate requires session token
    let (st_unauth, _) = http_get(addr, "/api/validate", None);
    assert_eq!(st_unauth, 401);

    // 3. /api/validate succeeds with token
    let (st_val, body_val) = http_get(addr, "/api/validate", Some(&token));
    assert_eq!(st_val, 200);
    let val: Value = serde_json::from_str(&body_val).unwrap();
    assert_eq!(val["valid"], true);

    // 4. /api/policy passes on reference sample
    let (st_pol, body_pol) = http_get(addr, "/api/policy", Some(&token));
    assert_eq!(st_pol, 200);
    let pol: Value = serde_json::from_str(&body_pol).unwrap();
    assert_eq!(pol["passed"], true);

    // 5. /api/graphs returns real parsed agent graph
    let (st_g, body_g) = http_get(addr, "/api/graphs", Some(&token));
    assert_eq!(st_g, 200);
    let g: Value = serde_json::from_str(&body_g).unwrap();
    assert!(!g["graphs"].as_array().unwrap().is_empty());

    // 6. /api/files lists aide.yaml & /api/file blocks path traversal
    let (st_f, body_f) = http_get(addr, "/api/files", Some(&token));
    assert_eq!(st_f, 200);
    assert!(body_f.contains("aide.yaml"));

    let (st_esc, _) = http_get(addr, "/api/file?path=../package.json", Some(&token));
    assert_eq!(st_esc, 403);

    // 7. Static Studio UI served from packages/studio/public/index.html
    let (st_idx, body_idx) = http_get(addr, "/", None);
    assert_eq!(st_idx, 200);
    assert!(body_idx.contains("<!doctype html>") || body_idx.contains("<!DOCTYPE html>") || body_idx.contains("<html"));

    // 8. Prometheus /metrics & SSE /api/stream
    let (st_m, body_m) = http_get(addr, "/metrics", None);
    assert_eq!(st_m, 200);
    assert!(body_m.contains("aide_studio_project_files"));

    let (st_sse, body_sse) = http_get(addr, "/api/stream", Some(&token));
    assert_eq!(st_sse, 200);
    assert!(body_sse.contains("event: snapshot"));
    assert!(body_sse.contains("rust-stage2"));

    handle.shutdown();
}

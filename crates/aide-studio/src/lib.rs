//! Native Rust Stage 2 Studio HTTP Server (#119).
//!
//! Built directly on `std::net::TcpListener` with zero external web framework bloat:
//! instant startup (<5ms), low memory footprint, session token auth, safe project-scoped
//! file I/O, static Studio UI serving, and native `aide-core` validation/policy/graph APIs.

use aide_core::{load_project, run_policy_checks, validate_project};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone)]
pub struct StudioConfig {
    pub project_dir: PathBuf,
    pub public_dir: Option<PathBuf>,
    pub host: String,
    pub port: u16,
    pub auth_token: Option<String>,
}

impl StudioConfig {
    pub fn new(project_dir: impl Into<PathBuf>, port: u16) -> Self {
        let project_dir = project_dir.into();
        Self {
            project_dir,
            public_dir: None,
            host: "127.0.0.1".to_string(),
            port,
            auth_token: Some(generate_session_token()),
        }
    }
}

pub struct StudioServerHandle {
    addr: SocketAddr,
    token: Option<String>,
    running: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl StudioServerHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn token(&self) -> Option<&str> {
        self.token.as_deref()
    }

    pub fn url(&self) -> String {
        match &self.token {
            Some(tok) => format!("http://{}/?token={tok}", self.addr),
            None => format!("http://{}/", self.addr),
        }
    }

    pub fn shutdown(mut self) {
        self.running.store(false, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for StudioServerHandle {
    fn drop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(handle) = self.thread.take() {
            let _ = TcpStream::connect(self.addr);
            let _ = handle.join();
        }
    }
}

fn generate_session_token() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id() as u128;
    format!("aide_rs_{:x}_{:x}", nanos, pid ^ 0x5a5a_cafe)
}

#[derive(Debug, Serialize)]
struct HealthResponse {
    status: &'static str,
    engine: &'static str,
    version: &'static str,
    uptime_ms: u128,
}

#[derive(Debug, Deserialize)]
struct WriteFileRequest {
    path: String,
    content: String,
}

struct HttpRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

/// Starts the native Rust Studio HTTP server in a background thread and returns a handle.
pub fn start_studio_server(config: StudioConfig) -> std::io::Result<StudioServerHandle> {
    let bind_addr = format!("{}:{}", config.host, config.port);
    let listener = TcpListener::bind(&bind_addr)?;
    listener.set_nonblocking(true)?;
    let addr = listener.local_addr()?;
    let running = Arc::new(AtomicBool::new(true));
    let running_loop = Arc::clone(&running);
    let token = config.auth_token.clone();
    let started_at = Instant::now();
    let cfg = Arc::new(config);

    let thread = thread::spawn(move || {
        while running_loop.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let cfg_c = Arc::clone(&cfg);
                    thread::spawn(move || {
                        let _ = handle_connection(stream, &cfg_c, started_at);
                    });
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(8));
                }
                Err(_) => break,
            }
        }
    });

    Ok(StudioServerHandle {
        addr,
        token,
        running,
        thread: Some(thread),
    })
}

/// Runs the native Rust Studio HTTP server blocking the current thread (used by `aide studio`).
pub fn run_studio_blocking(config: StudioConfig) -> std::io::Result<()> {
    let bind_addr = format!("{}:{}", config.host, config.port);
    let listener = TcpListener::bind(&bind_addr)?;
    let addr = listener.local_addr()?;
    let started_at = Instant::now();
    let cfg = Arc::new(config);

    let url = match &cfg.auth_token {
        Some(tok) => format!("http://{addr}/?token={tok}"),
        None => format!("http://{addr}/"),
    };
    println!("AIDE Studio (Rust Stage 2) running at {url}");
    println!("Project root: {}", cfg.project_dir.display());

    for stream in listener.incoming().flatten() {
        let cfg_c = Arc::clone(&cfg);
        thread::spawn(move || {
            let _ = handle_connection(stream, &cfg_c, started_at);
        });
    }
    Ok(())
}

fn handle_connection(mut stream: TcpStream, cfg: &StudioConfig, started_at: Instant) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let Some(req) = parse_http_request(&mut stream)? else {
        return Ok(());
    };

    if req.method == "OPTIONS" {
        return write_response(&mut stream, 204, "text/plain", b"");
    }

    if req.path == "/healthz" && req.method == "GET" {
        let body = serde_json::to_vec(&HealthResponse {
            status: "ok",
            engine: "rust-stage2",
            version: "1.0.0",
            uptime_ms: started_at.elapsed().as_millis(),
        })
        .unwrap_or_default();
        return write_response(&mut stream, 200, "application/json; charset=utf-8", &body);
    }

    if req.path == "/metrics" && req.method == "GET" {
        let mut files = Vec::new();
        collect_files(&cfg.project_dir, &cfg.project_dir, &mut files);
        let metrics = format!(
            "# HELP aide_studio_uptime_ms Rust Stage 2 Studio uptime in milliseconds\n# TYPE aide_studio_uptime_ms gauge\naide_studio_uptime_ms {}\n# HELP aide_studio_project_files Tracked files in active project\n# TYPE aide_studio_project_files gauge\naide_studio_project_files {}\n",
            started_at.elapsed().as_millis(),
            files.len()
        );
        return write_response(
            &mut stream,
            200,
            "text/plain; version=0.0.4; charset=utf-8",
            metrics.as_bytes(),
        );
    }

    if req.path.starts_with("/api/") {
        if let Some(expected) = &cfg.auth_token {
            let hdr = req.headers.get("x-aide-token").map(String::as_str);
            let q = req.query.get("token").map(String::as_str);
            if hdr != Some(expected.as_str()) && q != Some(expected.as_str()) {
                return write_json(
                    &mut stream,
                    401,
                    &json!({ "error": "Unauthorized: missing or invalid X-AIDE-Token" }),
                );
            }
        }
        return route_api(&mut stream, &req, cfg);
    }

    serve_static(&mut stream, &req.path, cfg)
}

fn route_api(stream: &mut TcpStream, req: &HttpRequest, cfg: &StudioConfig) -> std::io::Result<()> {
    let project_str = cfg.project_dir.to_string_lossy();
    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/project") => match load_project(&*project_str) {
            Ok(proj) => write_json(stream, 200, &proj),
            Err(err) => write_json(stream, 400, &json!({ "error": err.to_string() })),
        },
        ("GET", "/api/validate") => {
            let res = validate_project(&*project_str);
            write_json(stream, 200, &res)
        }
        ("GET", "/api/policy") => match load_project(&*project_str) {
            Ok(proj) => {
                let res = run_policy_checks(&proj);
                write_json(stream, 200, &res)
            }
            Err(err) => write_json(stream, 400, &json!({ "error": err.to_string() })),
        },
        ("GET", "/api/graphs") => match load_project(&*project_str) {
            Ok(proj) => write_json(stream, 200, &json!({ "graphs": proj.graphs })),
            Err(err) => write_json(stream, 400, &json!({ "error": err.to_string() })),
        },
        ("GET", "/api/stream") => {
            let val = validate_project(&*project_str);
            let event = json!({
                "type": "studio.snapshot",
                "engine": "rust-stage2",
                "valid": val.valid,
                "checkedFiles": val.checked_files
            });
            let frame = format!(
                "event: snapshot\ndata: {}\n\n",
                serde_json::to_string(&event).unwrap_or_default()
            );
            write_response(stream, 200, "text/event-stream; charset=utf-8", frame.as_bytes())
        }
        ("GET", "/api/files") => {
            let mut files = Vec::new();
            collect_files(&cfg.project_dir, &cfg.project_dir, &mut files);
            files.sort();
            write_json(stream, 200, &json!({ "files": files }))
        }
        ("GET", "/api/file") => {
            let rel = req.query.get("path").cloned().unwrap_or_default();
            match resolve_safe_path(&cfg.project_dir, &rel) {
                Ok(abs) => match fs::read_to_string(&abs) {
                    Ok(content) => write_json(stream, 200, &json!({ "path": rel, "content": content })),
                    Err(_) => write_json(stream, 404, &json!({ "error": "File not found" })),
                },
                Err(msg) => write_json(stream, 403, &json!({ "error": msg })),
            }
        }
        ("POST", "/api/file") => {
            let parsed: Result<WriteFileRequest, _> = serde_json::from_slice(&req.body);
            match parsed {
                Ok(payload) => match resolve_safe_path(&cfg.project_dir, &payload.path) {
                    Ok(abs) => {
                        if let Some(parent) = abs.parent() {
                            let _ = fs::create_dir_all(parent);
                        }
                        match fs::write(&abs, payload.content.as_bytes()) {
                            Ok(()) => write_json(stream, 200, &json!({ "saved": true, "path": payload.path })),
                            Err(e) => write_json(stream, 500, &json!({ "error": e.to_string() })),
                        }
                    }
                    Err(msg) => write_json(stream, 403, &json!({ "error": msg })),
                },
                Err(e) => write_json(stream, 400, &json!({ "error": format!("Invalid JSON: {e}") })),
            }
        }
        _ => write_json(stream, 404, &json!({ "error": format!("Not found: {}", req.path) })),
    }
}

fn serve_static(stream: &mut TcpStream, req_path: &str, cfg: &StudioConfig) -> std::io::Result<()> {
    let Some(public_dir) = &cfg.public_dir else {
        let html = format!(
            "<!doctype html><html><body><h1>AIDE Studio (Rust Stage 2)</h1><p>Project: {}</p><p>API ready at <code>/healthz</code>, <code>/api/project</code>, <code>/api/validate</code>, <code>/api/policy</code>, <code>/api/graphs</code>, <code>/api/files</code>.</p></body></html>",
            cfg.project_dir.display()
        );
        return write_response(stream, 200, "text/html; charset=utf-8", html.as_bytes());
    };

    let rel = if req_path == "/" || req_path.is_empty() {
        "index.html"
    } else {
        req_path.trim_start_matches('/')
    };

    match resolve_safe_path(public_dir, rel) {
        Ok(abs) if abs.is_file() => {
            let bytes = fs::read(&abs)?;
            let mime = mime_for_path(&abs);
            write_response(stream, 200, mime, &bytes)
        }
        Ok(_) => write_response(stream, 404, "text/plain; charset=utf-8", b"Not Found"),
        Err(_) => write_response(stream, 403, "text/plain; charset=utf-8", b"Forbidden"),
    }
}

fn resolve_safe_path(root: &Path, rel: &str) -> Result<PathBuf, &'static str> {
    if rel.is_empty() || rel.contains('\0') {
        return Err("Invalid empty path");
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err("Absolute paths are forbidden");
    }
    let mut normalized = PathBuf::new();
    for comp in rel_path.components() {
        match comp {
            Component::Normal(p) => normalized.push(p),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Path escapes project root");
            }
        }
    }
    let joined = root.join(&normalized);
    if let (Ok(canon_root), Ok(canon_target)) = (fs::canonicalize(root), fs::canonicalize(&joined)) {
        if !canon_target.starts_with(&canon_root) {
            return Err("Path escapes project root");
        }
    }
    Ok(joined)
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name_s = name.to_string_lossy();
        if matches!(
            name_s.as_ref(),
            ".git" | "node_modules" | "target" | "dist" | "__pycache__"
        ) {
            continue;
        }
        if path.is_dir() {
            collect_files(root, &path, out);
        } else if let Ok(rel) = path.strip_prefix(root) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

fn mime_for_path(p: &Path) -> &'static str {
    match p.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        _ => "application/octet-stream",
    }
}

fn parse_http_request(stream: &mut TcpStream) -> std::io::Result<Option<HttpRequest>> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    let n = reader.read_line(&mut request_line)?;
    if n == 0 {
        return Ok(None);
    }
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(None);
    }
    let method = parts[0].to_string();
    let raw_target = parts[1];
    let (path, query) = split_path_and_query(raw_target);

    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line)?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_len: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
        .min(8 * 1024 * 1024);

    let mut body = vec![0u8; content_len];
    if content_len > 0 {
        reader.read_exact(&mut body)?;
    }

    Ok(Some(HttpRequest {
        method,
        path,
        query,
        headers,
        body,
    }))
}

fn split_path_and_query(target: &str) -> (String, HashMap<String, String>) {
    let mut query = HashMap::new();
    let (path_part, query_part) = match target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (target, None),
    };
    if let Some(q) = query_part {
        for pair in q.split('&') {
            if pair.is_empty() {
                continue;
            }
            if let Some((k, v)) = pair.split_once('=') {
                query.insert(percent_decode(k), percent_decode(v));
            }
        }
    }
    (percent_decode(path_part), query)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn write_json(stream: &mut TcpStream, status: u16, value: &impl Serialize) -> std::io::Result<()> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    write_response(stream, status, "application/json; charset=utf-8", &body)
}

fn write_response(stream: &mut TcpStream, status: u16, content_type: &str, body: &[u8]) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        500 => "Internal Server Error",
        _ => "OK",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

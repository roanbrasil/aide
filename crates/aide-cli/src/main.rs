//! `aide` command line (Rust engine). Commands are ported one by one from the Node CLI
//! and keep its output and exit codes.

use aide_core::{load_project, run_policy_checks, validate_project};
use aide_studio::{run_studio_blocking, StudioConfig};
use serde::Serialize;
use std::path::PathBuf;
use std::process::ExitCode;

const HELP: &str = "aide (Rust engine, Stage 2)

Usage:
  aide validate [--project <dir>] [--json]       Check every project file against its schema
  aide policy check [--project <dir>] [--json]   Run the guardrails in policies/
  aide graph inspect [--project <dir>] [--json]  Show the agent graph read from code
  aide studio [--project <dir>] [--port <n>] [--public <dir>] [--no-auth]
                                                 Start the native Rust Stage 2 Studio HTTP server

Commands not listed here are still served by the Node CLI.";

fn print_json(value: &impl Serialize) {
    println!("{}", serde_json::to_string_pretty(value).expect("serializable"));
}

fn run(args: &[String]) -> Result<bool, String> {
    let mut positional = Vec::new();
    let mut project_dir = ".".to_string();
    let mut public_dir: Option<PathBuf> = None;
    let mut port: u16 = 4310;
    let mut no_auth = false;
    let mut json = false;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--json" => json = true,
            "--no-auth" => no_auth = true,
            "--project" => project_dir = rest.next().ok_or("--project needs a folder")?.clone(),
            "--public" => {
                public_dir = Some(PathBuf::from(rest.next().ok_or("--public needs a folder")?));
            }
            "--port" => {
                let raw = rest.next().ok_or("--port needs a number")?;
                port = raw.parse::<u16>().map_err(|_| format!("Invalid port {raw}"))?;
            }
            flag if flag.starts_with("--") => return Err(format!("Unknown option {flag}")),
            other => positional.push(other),
        }
    }

    match positional.as_slice() {
        ["validate"] => {
            let res = validate_project(&project_dir);
            if json {
                print_json(&res);
            } else {
                println!(
                    "Validated {} file(s): {}",
                    res.checked_files,
                    if res.valid { "OK" } else { "FAILED" }
                );
                for issue in &res.issues {
                    println!(
                        "  [{}] {}: {}",
                        issue.severity.to_uppercase(),
                        issue.file,
                        issue.message
                    );
                }
            }
            Ok(res.valid)
        }
        ["policy", "check"] => {
            let project = load_project(&project_dir).map_err(|e| e.to_string())?;
            let res = run_policy_checks(&project);
            if json {
                print_json(&res);
            } else {
                println!(
                    "Policy Check: {} ({} rules, {} errors, {} warnings)",
                    if res.passed { "PASSED" } else { "FAILED" },
                    res.checked_rules,
                    res.errors,
                    res.warnings
                );
                for d in &res.diagnostics {
                    println!(
                        "  {}:{}:{} [{}] ({}) {}",
                        d.file, d.line, d.column, d.severity, d.rule_id, d.message
                    );
                }
            }
            Ok(res.passed)
        }
        ["graph", "inspect"] => {
            let project = load_project(&project_dir).map_err(|e| e.to_string())?;
            if json {
                print_json(&project.graphs);
            } else {
                for graph in &project.graphs {
                    println!(
                        "{} ({}): {} node(s), {} edge(s)",
                        graph.agent_id,
                        graph.entry_file,
                        graph.nodes.len(),
                        graph.edges.len()
                    );
                    for node in &graph.nodes {
                        println!("  [{}] {} -> {}() line {}", node.kind, node.id, node.handler, node.line);
                    }
                }
            }
            Ok(true)
        }
        ["studio"] => {
            let mut cfg = StudioConfig::new(PathBuf::from(&project_dir), port);
            cfg.public_dir = public_dir;
            if no_auth {
                cfg.auth_token = None;
            }
            run_studio_blocking(cfg).map_err(|e| e.to_string())?;
            Ok(true)
        }
        [] | ["help"] => {
            println!("{HELP}");
            Ok(true)
        }
        other => Err(format!("Unknown command \"{}\". Run `aide help`.", other.join(" "))),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(message) => {
            eprintln!("Error: {message}");
            ExitCode::from(2)
        }
    }
}

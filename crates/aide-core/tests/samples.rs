//! The Rust engine must accept every sample project shipped in the repository.

use aide_core::{load_project, parse_agent_graph, run_policy_checks, validate_project};
use std::path::PathBuf;

fn examples() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples")
}

#[test]
fn every_sample_loads_validates_and_passes_its_guardrails() {
    let mut count = 0;
    for entry in std::fs::read_dir(examples()).unwrap() {
        let dir = entry.unwrap().path();
        let validation = validate_project(&dir);
        assert!(validation.valid, "{}: {:?}", dir.display(), validation.issues);
        let project = load_project(&dir).unwrap();
        assert!(run_policy_checks(&project).passed, "{}", dir.display());
        count += 1;
    }
    assert!(count >= 6);
}

#[test]
fn reads_blocks_and_links_from_python_and_typescript() {
    let python = "@aide.node(id=\"a\", kind=\"tool\", label=\"It's \\\"A\\\"\", x=10)\ndef run_a(s):\n    pass\nagent.connect(\"a\", \"b\", condition=\"ok\")\n";
    let graph = parse_agent_graph("g", "agents/a.py", "python", python);
    assert_eq!(graph.nodes[0].handler, "run_a");
    assert_eq!(graph.nodes[0].label, "It's \"A\"");
    assert_eq!(graph.nodes[0].line, 2);
    assert_eq!(graph.edges[0].condition.as_deref(), Some("ok"));

    let ts = "aide.node({ id: \"a\", label: \"x: y\", kind: \"router\" }, function h() {})\nagent.connect('a', 'b')";
    let graph = parse_agent_graph("g", "agents/a.ts", "typescript", ts);
    assert_eq!(
        (graph.nodes[0].label.as_str(), graph.nodes[0].kind.as_str()),
        ("x: y", "router")
    );
    assert_eq!(graph.edges.len(), 1);
}

#[test]
fn reports_a_missing_manifest() {
    assert!(load_project(env!("CARGO_MANIFEST_DIR")).is_err());
    assert!(!validate_project(env!("CARGO_MANIFEST_DIR")).valid);
}

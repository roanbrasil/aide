//! Reads the agent graph (blocks and links) declared in an agent source file.

use regex::Regex;
use serde::Serialize;
use serde_json::{Number, Value};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

const VALID_KINDS: [&str; 18] = [
    "model",
    "tool",
    "router",
    "memory",
    "human_in_loop",
    "loop",
    "parallel",
    "condition",
    "subagent",
    "harness",
    "planner",
    "supervisor",
    "retriever",
    "schema",
    "transform",
    "guardrail",
    "judge",
    "pii_redact",
];

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Position {
    pub x: Number,
    pub y: Number,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AgentGraphNode {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub handler: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    pub line: usize,
    pub position: Position,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct AgentGraphEdge {
    pub from: String,
    pub to: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentGraph {
    pub agent_id: String,
    pub entry_file: String,
    pub runtime: String,
    pub nodes: Vec<AgentGraphNode>,
    pub edges: Vec<AgentGraphEdge>,
}

static ATTR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(\w+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(-?\d+(?:\.\d+)?))"#).unwrap()
});
static UNESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\\(["'\\])"#).unwrap());
static STRING_OR_COLON: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|:"#).unwrap());
static PY_NODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@aide\.node\((.*)\)").unwrap());
static PY_DEF: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:async\s+)?def\s+(\w+)\s*\(").unwrap());
static PY_EDGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"agent\.connect\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["'](?:\s*,\s*(?:condition\s*=\s*)?["']([^"']+)["'])?\s*\)"#)
        .unwrap()
});
static TS_NODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"aide\.node\(\s*\{([^}]+)\}").unwrap());
static TS_EDGE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"agent\.connect\(\s*["']([^"']+)["']\s*,\s*["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?\s*\)"#)
        .unwrap()
});

/// `key=value` pairs where the value is a quoted string or a number.
fn parse_attrs(raw: &str) -> HashMap<String, String> {
    ATTR.captures_iter(raw)
        .map(|c| {
            let value = match c.get(2).or(c.get(3)) {
                Some(quoted) => UNESCAPE.replace_all(quoted.as_str(), "$1").into_owned(),
                None => c.get(4).map_or(String::new(), |m| m.as_str().to_string()),
            };
            (c[1].to_string(), value)
        })
        .collect()
}

/// `key: value` pairs of a TypeScript object literal; colons inside strings are left alone.
fn parse_object_attrs(raw: &str) -> HashMap<String, String> {
    let as_assignments = STRING_OR_COLON.replace_all(raw, |c: &regex::Captures| {
        c.get(1).map_or("=".to_string(), |s| s.as_str().to_string())
    });
    parse_attrs(&as_assignments)
}

fn number(text: Option<&String>, fallback: usize) -> Number {
    match text.filter(|t| !t.is_empty()).and_then(|t| t.parse::<f64>().ok()) {
        Some(v) if v.fract() == 0.0 => Number::from(v as i64),
        Some(v) => Number::from_f64(v).unwrap_or_else(|| Number::from(fallback)),
        None => Number::from(fallback),
    }
}

fn node(attrs: &HashMap<String, String>, handler: String, line: usize, index: usize) -> AgentGraphNode {
    let text = |key: &str| attrs.get(key).filter(|v| !v.is_empty()).cloned();
    AgentGraphNode {
        id: text("id").unwrap_or_else(|| handler.clone()),
        label: text("label").unwrap_or_else(|| handler.clone()),
        kind: text("kind")
            .filter(|k| VALID_KINDS.contains(&k.as_str()))
            .unwrap_or_else(|| "model".into()),
        description: attrs.get("description").cloned(),
        model: attrs.get("model").cloned(),
        tool: attrs.get("tool").cloned(),
        line,
        position: Position {
            x: number(attrs.get("x"), 80 + index * 240),
            y: number(attrs.get("y"), 120),
        },
        handler,
    }
}

fn edge(c: regex::Captures) -> AgentGraphEdge {
    AgentGraphEdge {
        from: c[1].into(),
        to: c[2].into(),
        condition: c.get(3).map(|m| m.as_str().into()),
    }
}

pub fn parse_agent_graph(agent_id: &str, entry_file: &str, runtime: &str, source: &str) -> AgentGraph {
    let lines: Vec<&str> = source.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    let mut nodes = Vec::new();
    let mut edges = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if runtime == "python" {
            if let Some(dec) = PY_NODE.captures(line) {
                let attrs = parse_attrs(&dec[1]);
                let fallback = attrs.get("id").filter(|v| !v.is_empty()).cloned();
                let fallback = fallback.unwrap_or_else(|| format!("node_{}", nodes.len() + 1));
                // The handler is the first `def` within the next four lines.
                let def = (i + 1..lines.len().min(i + 5))
                    .find_map(|j| PY_DEF.captures(lines[j]).map(|d| (d[1].to_string(), j + 1)));
                let (handler, def_line) = def.unwrap_or((fallback, i + 1));
                nodes.push(node(&attrs, handler, def_line, nodes.len()));
            }
            edges.extend(PY_EDGE.captures(line).map(edge));
        } else {
            if let Some(found) = TS_NODE.captures(line) {
                let attrs = parse_object_attrs(&found[1]);
                let named = |k: &str| attrs.get(k).filter(|v| !v.is_empty()).cloned();
                let handler = named("handler")
                    .or(named("id"))
                    .unwrap_or_else(|| format!("node_{}", nodes.len() + 1));
                nodes.push(node(&attrs, handler, i + 1, nodes.len()));
            }
            edges.extend(TS_EDGE.captures(line).map(edge));
        }
    }
    AgentGraph {
        agent_id: agent_id.into(),
        entry_file: entry_file.into(),
        runtime: runtime.into(),
        nodes,
        edges,
    }
}

/// Graph of one `agents:` entry of the manifest. A missing file gives an empty graph.
pub fn load_agent_graph(root: &Path, agent: &Value) -> AgentGraph {
    let field = |key: &str| agent[key].as_str().unwrap_or_default();
    let source = fs::read_to_string(root.join(field("entry"))).unwrap_or_default();
    parse_agent_graph(field("id"), field("entry"), field("runtime"), &source)
}

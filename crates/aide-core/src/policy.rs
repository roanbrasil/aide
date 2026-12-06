//! Guardrail checks from `policies/*.yaml` against the manifest, agent code, evals and contracts.

use crate::project::Project;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs;

const DEFAULT_PATTERNS: [(&str, &str); 3] = [
    ("SSN", r"\b\d{3}-\d{2}-\d{4}\b"),
    ("CPF", r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b"),
    ("Hardcoded API Key", r"\b(?:sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b"),
];

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub rule_id: String,
    pub policy_id: String,
    pub severity: String,
    pub message: String,
    pub file: String,
    pub line: usize,
    pub column: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyCheckResult {
    pub passed: bool,
    pub checked_policies: usize,
    pub checked_rules: usize,
    pub errors: usize,
    pub warnings: usize,
    pub diagnostics: Vec<Diagnostic>,
}

fn text<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn list<'a>(value: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    value[key].as_array().into_iter().flatten()
}

pub fn run_policy_checks(project: &Project) -> PolicyCheckResult {
    let mut diagnostics = Vec::new();
    let mut checked_rules = 0;

    for policy in &project.policies {
        for rule in list(policy, "rules") {
            checked_rules += 1;
            let mut report = |message: String, file: &str, line: usize, column: usize, node_id: Option<String>| {
                diagnostics.push(Diagnostic {
                    rule_id: text(rule, "id").into(),
                    policy_id: text(policy, "id").into(),
                    severity: text(rule, "severity").into(),
                    message,
                    file: file.into(),
                    line,
                    column,
                    node_id,
                })
            };
            let rule_id = text(rule, "id");

            match text(rule, "type") {
                "pii_guard" | "forbidden_pattern" => {
                    let custom: Vec<&str> = list(rule, "patterns").filter_map(Value::as_str).collect();
                    let sources: Vec<(&str, &str)> = if custom.is_empty() {
                        DEFAULT_PATTERNS.to_vec()
                    } else {
                        custom.iter().map(|p| (*p, *p)).collect()
                    };
                    // A pattern the regex engine rejects is reported instead of being skipped silently.
                    let mut patterns = Vec::new();
                    for (name, source) in sources {
                        match Regex::new(source) {
                            Ok(regex) => patterns.push((name, regex)),
                            Err(e) => report(
                                format!("Policy \"{rule_id}\" has an invalid pattern \"{source}\": {e}"),
                                text(policy, "filePath"),
                                1,
                                1,
                                None,
                            ),
                        }
                    }
                    for agent in list(&project.manifest, "agents") {
                        let entry = text(agent, "entry");
                        let Ok(source) = fs::read_to_string(project.root_dir.join(entry)) else {
                            continue;
                        };
                        for (index, line) in source.split('\n').enumerate() {
                            for (name, regex) in &patterns {
                                if let Some(found) = regex.find(line) {
                                    // Columns count UTF-16 units, as editors and the TypeScript engine do.
                                    let column = line[..found.start()].encode_utf16().count() + 1;
                                    report(
                                        format!("Policy \"{rule_id}\" violation ({name}): avoid embedding sensitive data or forbidden pattern \"{}\"", found.as_str()),
                                        entry,
                                        index + 1,
                                        column,
                                        None,
                                    );
                                }
                            }
                        }
                    }
                }
                "tool_allowlist" => {
                    let allowed: Vec<&str> = list(rule, "allowedTools").filter_map(Value::as_str).collect();
                    for graph in &project.graphs {
                        for node in &graph.nodes {
                            let Some(tool) = node.tool.as_deref().filter(|t| !t.is_empty()) else {
                                continue;
                            };
                            if node.kind == "tool" && !allowed.contains(&tool) {
                                report(
                                    format!(
                                        "Tool \"{tool}\" on node \"{}\" is not in allowedTools [{}]",
                                        node.id,
                                        allowed.join(", ")
                                    ),
                                    &graph.entry_file,
                                    node.line,
                                    1,
                                    Some(node.id.clone()),
                                );
                            }
                        }
                    }
                }
                "eval_coverage" => {
                    let covered: HashSet<&str> = project.evals.iter().map(|e| text(e, "agent")).collect();
                    for agent in list(&project.manifest, "agents") {
                        if !covered.contains(text(agent, "id")) {
                            report(
                                format!("Agent \"{}\" has no eval suite coverage in evals/", text(agent, "id")),
                                text(agent, "entry"),
                                1,
                                1,
                                None,
                            );
                        }
                    }
                }
                "network_isolation" => {
                    if project.manifest["network"]["mode"].as_str().unwrap_or("open") == "open" {
                        report(
                            "Project network.mode is \"open\"; air-gapped client environments require \"closed\" or \"allowlist\"".into(),
                            "aide.yaml",
                            1,
                            1,
                            None,
                        );
                    }
                }
                "contract_enforcement" => {
                    let wanted = text(rule, "contract");
                    if !wanted.is_empty() && !project.contracts.iter().any(|c| text(c, "id") == wanted) {
                        let file = policy["filePath"].as_str().unwrap_or("policies/");
                        report(
                            format!("Required data contract \"{wanted}\" not found in contracts/"),
                            file,
                            1,
                            1,
                            None,
                        );
                    }
                }
                _ => {}
            }
        }
    }

    let count = |severity: &str| diagnostics.iter().filter(|d| d.severity == severity).count();
    let (errors, warnings) = (count("error"), count("warning"));
    PolicyCheckResult {
        passed: errors == 0,
        checked_policies: project.policies.len(),
        checked_rules,
        errors,
        warnings,
        diagnostics,
    }
}

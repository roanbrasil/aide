//! Validates project files against the JSON schemas shared with the TypeScript engine.

use crate::project::{yaml_files, TYPED_DIRS};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::Path;

macro_rules! schema {
    ($name:literal) => {
        (
            $name,
            include_str!(concat!("../../../packages/core/schemas/", $name, ".schema.json")),
        )
    };
}

/// The schemas are compiled into the binary so it works without the repository.
const SCHEMAS: [(&str, &str); 8] = [
    schema!("aide"),
    schema!("contract"),
    schema!("deploy"),
    schema!("discovery"),
    schema!("eval"),
    schema!("flow"),
    schema!("hook"),
    schema!("policy"),
];

#[derive(Debug, Serialize, PartialEq)]
pub struct ValidationIssue {
    pub file: String,
    pub schema: String,
    pub message: String,
    pub severity: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationResult {
    pub valid: bool,
    pub checked_files: usize,
    pub issues: Vec<ValidationIssue>,
}

pub fn validate_project(root_dir: impl AsRef<Path>) -> ValidationResult {
    let root = root_dir.as_ref();
    let mut issues = Vec::new();
    let mut checked_files = 0;
    let mut files = vec![("aide.yaml".to_string(), "aide")];
    for (dir, schema) in TYPED_DIRS {
        files.extend(yaml_files(root, dir).into_iter().map(|f| (f, schema)));
    }

    for (file, schema_name) in files {
        let mut report = |message: String| {
            issues.push(ValidationIssue {
                file: file.clone(),
                schema: schema_name.into(),
                message,
                severity: "error".into(),
            })
        };
        let Ok(text) = fs::read_to_string(root.join(&file)) else {
            report(format!("Required file not found: {file}"));
            continue;
        };
        checked_files += 1;
        let doc: Value = match serde_yaml::from_str(&text) {
            Ok(doc) => doc,
            Err(e) => {
                report(format!("YAML syntax error: {e}"));
                continue;
            }
        };
        let source = SCHEMAS
            .iter()
            .find(|(name, _)| *name == schema_name)
            .expect("known schema")
            .1;
        let schema: Value = serde_json::from_str(source).expect("embedded schema is valid JSON");
        let validator = jsonschema::validator_for(&schema).expect("embedded schema compiles");
        for error in validator.iter_errors(&doc) {
            let at = error.instance_path.to_string();
            report(format!("{} {error}", if at.is_empty() { "/" } else { &at }));
        }
    }
    ValidationResult {
        valid: issues.is_empty(),
        checked_files,
        issues,
    }
}

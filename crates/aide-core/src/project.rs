//! Loads `aide.yaml` and the typed folders of a project.

use crate::graph::{load_agent_graph, AgentGraph};
use crate::{Error, Result};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

/// Folder name and the schema that validates its YAML files.
pub const TYPED_DIRS: [(&str, &str); 7] = [
    ("discovery", "discovery"),
    ("contracts", "contract"),
    ("evals", "eval"),
    ("policies", "policy"),
    ("flows", "flow"),
    ("hooks", "hook"),
    ("deploy", "deploy"),
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub root_dir: PathBuf,
    pub manifest: Value,
    pub discovery: Vec<Value>,
    pub contracts: Vec<Value>,
    pub evals: Vec<Value>,
    pub policies: Vec<Value>,
    pub flows: Vec<Value>,
    pub hooks: Vec<Value>,
    pub deploy_targets: Vec<Value>,
    pub graphs: Vec<AgentGraph>,
}

/// YAML files of a folder in name order, as paths relative to the project root.
pub fn yaml_files(root: &Path, sub_dir: &str) -> Vec<String> {
    let Ok(entries) = fs::read_dir(root.join(sub_dir)) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.ends_with(".yaml") || n.ends_with(".yml"))
        .collect();
    names.sort();
    names.into_iter().map(|n| format!("{sub_dir}/{n}")).collect()
}

pub fn read_yaml(root: &Path, rel_path: &str) -> Result<Value> {
    let text = fs::read_to_string(root.join(rel_path))?;
    serde_yaml::from_str(&text).map_err(|e| Error::Yaml {
        file: rel_path.to_string(),
        message: e.to_string(),
    })
}

fn load_dir(root: &Path, sub_dir: &str) -> Result<Vec<Value>> {
    yaml_files(root, sub_dir)
        .into_iter()
        .map(|rel_path| {
            let mut doc = read_yaml(root, &rel_path)?;
            if let Value::Object(map) = &mut doc {
                map.insert("filePath".into(), Value::String(rel_path));
            }
            Ok(doc)
        })
        .collect()
}

pub fn load_project(root_dir: impl AsRef<Path>) -> Result<Project> {
    let root =
        fs::canonicalize(root_dir.as_ref()).map_err(|_| Error::NoManifest(root_dir.as_ref().display().to_string()))?;
    if !root.join("aide.yaml").is_file() {
        return Err(Error::NoManifest(root.display().to_string()));
    }
    let manifest = read_yaml(&root, "aide.yaml")?;
    let graphs = manifest["agents"]
        .as_array()
        .map(|agents| agents.iter().map(|a| load_agent_graph(&root, a)).collect())
        .unwrap_or_default();
    Ok(Project {
        discovery: load_dir(&root, "discovery")?,
        contracts: load_dir(&root, "contracts")?,
        evals: load_dir(&root, "evals")?,
        policies: load_dir(&root, "policies")?,
        flows: load_dir(&root, "flows")?,
        hooks: load_dir(&root, "hooks")?,
        deploy_targets: load_dir(&root, "deploy")?,
        graphs,
        manifest,
        root_dir: root,
    })
}

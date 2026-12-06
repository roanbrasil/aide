//! AIDE engine in Rust. Ported module by module from `packages/core` (TypeScript);
//! both implementations are kept in step by `scripts/parity.mjs`.

pub mod graph;
pub mod policy;
pub mod project;
pub mod validate;

pub use graph::{parse_agent_graph, AgentGraph, AgentGraphEdge, AgentGraphNode};
pub use policy::{run_policy_checks, Diagnostic, PolicyCheckResult};
pub use project::{load_project, Project};
pub use validate::{validate_project, ValidationIssue, ValidationResult};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("No aide.yaml manifest found in {0}")]
    NoManifest(String),
    #[error("{file}: {message}")]
    Yaml { file: String, message: String },
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

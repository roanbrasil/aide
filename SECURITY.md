# Security Policy

## Air-Gap & Closed-Network Commitment

AIDE is designed for Forward Deployed Engineers operating inside sensitive enterprise and air-gapped environments:
- AIDE makes **zero outbound telemetry calls**.
- Network endpoints are explicitly declared in `aide.yaml` under `network.allowedEndpoints`.
- Execution traces in `.aide/runs/` are gitignored by default to prevent accidental credential or PII commits.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue. Instead, report it privately via GitHub Security Advisories or email the maintainers with reproduction steps.

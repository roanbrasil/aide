# Security Policy

## Air-Gap & Closed-Network Commitment

AIDE is designed for Forward Deployed Engineers operating inside sensitive enterprise and air-gapped environments:
- AIDE makes **zero outbound telemetry calls**.
- Network endpoints are explicitly declared in `aide.yaml` under `network.allowedEndpoints`.
- Execution traces in `.aide/runs/` are gitignored by default to prevent accidental credential or PII commits.

## Local secrets

`aide secrets` encrypts values in `~/.config/aide/secrets.enc.json`. The key comes from the host name and user name, so it does not protect the vault from another program running as the same user. If the vault cannot be read, AIDE leaves it unchanged and refuses to save. After renaming a host, set `AIDE_VAULT_HOST` to the old name and save one secret to encrypt the vault again.

## Running commands

`aide sandbox` checks commands against an allowlist. It does not isolate them. Run untrusted code in a container.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue. Instead, report it privately via GitHub Security Advisories or email the maintainers with reproduction steps.

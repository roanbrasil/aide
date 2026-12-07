---
scope: global
---
# Meridian Mutual FDE Behavioral Rules

- Never log claimant SSNs, emails, or policy holder names in plain text.
- Always normalize legacy policy prefixes (`LEGACY-POL-*`) before invoking `policy_core_lookup`.
- Claims exceeding $10,000 must route to human review before payout authorization.
- Keep all outbound model and tool calls strictly within the closed client VPC allowlist.

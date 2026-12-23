---
name: aide-harden
description: Run AIDE whole-project policy checks, PII/secret scans, and SARIF exports.
---
# AIDE Harden
1. Run `aide policy check --sarif` to detect PII (CPF/CNPJ/SSN/Luhn), secrets, and coverage gaps.
2. Use scoped `aide-ignore-next-line: <ruleId>` only when explicitly reviewed.
3. Verify `network.mode: closed` for air-gapped client projects.

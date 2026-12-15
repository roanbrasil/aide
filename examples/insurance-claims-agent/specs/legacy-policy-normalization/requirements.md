# Requirements — legacy-policy-normalization

## Summary
Normalize legacy policy prefixes (`LEGACY-POL-*`) before invoking policy core lookup, and reject claims without a verified policy.

## Requirements
- **REQ-001**: Normalize `LEGACY-POL-XX` identifiers to `POL-200XX` before policy lookup.
- **REQ-002**: Reject claims missing a `policy_id` with status `missing_policy_id`.

## Acceptance Criteria
- **AC-001** [REQ-001]: Legacy policy prefix `LEGACY-POL-` is normalized and verified.
- **AC-002** [REQ-002]: Claims without `policy_id` return `missing_policy_id` and are not approved.

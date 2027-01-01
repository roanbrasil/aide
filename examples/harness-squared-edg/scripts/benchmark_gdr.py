#!/usr/bin/env python3
"""Measure real HarnessMM GDR / CCS call savings over evals/datasets/edg-cases.jsonl."""

from __future__ import annotations

import json
import pathlib
import sys
import types


def _install_aide_shim() -> None:
    aide_mod = types.ModuleType("aide")

    def node(**_kwargs):
        def decorator(fn):
            return fn
        return decorator

    aide_mod.node = node
    sys.modules["aide"] = aide_mod

    class _AgentStub:
        def connect(self, *_args, **_kwargs) -> None:
            return None

    import builtins
    builtins.aide = aide_mod  # type: ignore[attr-defined]
    builtins.agent = _AgentStub()  # type: ignore[attr-defined]


def main() -> int:
    root = pathlib.Path(__file__).resolve().parent.parent
    _install_aide_shim()
    sys.path.insert(0, str(root / "agents"))
    import harness_agent  # type: ignore[import-not-found]

    dataset_path = root / "evals" / "datasets" / "edg-cases.jsonl"
    cases = [
        json.loads(line)
        for line in dataset_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    hits = 0
    misses = 0
    calls_used = 0
    calls_saved = 0
    certificates: dict[str, int] = {}
    fallback_reasons: dict[str, int] = {}
    mismatches: list[str] = []

    for item in cases:
        state = dict(item["input"])
        state = harness_agent.triage(state)
        state = harness_agent.call_tool(state)
        state = harness_agent.edg_guard(state)
        state = harness_agent.compose_ledger(state)

        ledger = state["ledger"]
        calls_used += int(ledger["llm_calls_used"])
        calls_saved += int(ledger["llm_calls_saved"])
        if ledger["reuse_hit"]:
            hits += 1
            cert = ledger["edg_certificate"]
            certificates[cert] = certificates.get(cert, 0) + 1
        else:
            misses += 1
            reason = state.get("fallback_reason", "unknown")
            fallback_reasons[reason] = fallback_reasons.get(reason, 0) + 1

        for key, expected_val in item.get("expected", {}).items():
            if state.get(key) != expected_val:
                mismatches.append(f"{item['id']}: {key}={state.get(key)!r} != {expected_val!r}")

    total_possible = calls_used + calls_saved
    avoided_pct = round((calls_saved / total_possible) * 100, 1) if total_possible else 0.0
    report = {
        "dataset": "evals/datasets/edg-cases.jsonl",
        "total_cases": len(cases),
        "gdr_hits": hits,
        "guard_misses": misses,
        "llm_calls_used": calls_used,
        "llm_calls_saved": calls_saved,
        "calls_avoided_pct": avoided_pct,
        "certificates": certificates,
        "fallback_reasons": fallback_reasons,
        "mismatches": mismatches,
    }
    print(json.dumps(report, indent=2))
    return 0 if not mismatches else 1


if __name__ == "__main__":
    raise SystemExit(main())

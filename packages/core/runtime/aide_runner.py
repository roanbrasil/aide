"""Executes an AIDE agent graph for real. Usage: aide_runner.py <entry.py>  (initial state as JSON on stdin)."""
import builtins
import contextlib
import json
import os
import runpy
import sys
import time
import traceback

NODES, EDGES = {}, []


class _Aide:
    def node(self, id=None, **_attrs):
        def register(fn):
            NODES[id or fn.__name__] = fn
            return fn

        return register


class _Agent:
    def connect(self, source, target, condition=None):
        EDGES.append((source, target, condition))


def _follows(condition, state):
    return not condition or state.get("route") == condition or bool(state.get(condition))


def main():
    entry = os.path.abspath(sys.argv[1])
    state = json.loads(sys.stdin.read() or "{}")
    builtins.aide, builtins.agent = _Aide(), _Agent()
    sys.dont_write_bytecode = True
    sys.path.insert(0, os.path.dirname(entry))
    steps, error = [], None
    # Anything the agent prints goes to stderr so stdout stays pure JSON.
    with contextlib.redirect_stdout(sys.stderr):
        try:
            runpy.run_path(entry, run_name="aide_agent")
            targets = {t for _, t, _ in EDGES}
            queue = [n for n in NODES if n not in targets][:1]
            visited = set()
            while queue:
                node_id = queue.pop(0)
                if node_id in visited or node_id not in NODES:
                    continue
                visited.add(node_id)
                before, started = dict(state), time.perf_counter()
                step = {"nodeId": node_id, "input": before, "status": "ok"}
                try:
                    out = NODES[node_id](dict(state))
                    state = out if isinstance(out, dict) else state
                    step["output"] = out
                except Exception as exc:
                    step.update(status="error", output=None, error=f"{type(exc).__name__}: {exc}")
                    error = step["error"]
                step["durationMs"] = round((time.perf_counter() - started) * 1000, 2)
                steps.append(step)
                if error:
                    break
                queue.extend(t for s, t, c in EDGES if s == node_id and _follows(c, state))
        except Exception:
            error = traceback.format_exc(limit=3)
    sys.__stdout__.write(json.dumps({"steps": steps, "state": state, "error": error}, default=str))


if __name__ == "__main__":
    main()

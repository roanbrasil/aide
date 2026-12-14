"""Executes an AIDE agent graph for real. Usage: aide_runner.py <entry.py>  (initial state as JSON on stdin)."""
import builtins
import concurrent.futures
import contextlib
import json
import os
import runpy
import sys
import time
import traceback

NODES, NODE_ATTRS, EDGES = {}, {}, []


class _Aide:
    def node(self, id=None, **attrs):
        def register(fn):
            nid = id or fn.__name__
            NODES[nid] = fn
            NODE_ATTRS[nid] = attrs
            return fn

        return register


class _Agent:
    def connect(self, source, target, condition=None):
        EDGES.append((source, target, condition))


def _follows(condition, state):
    return not condition or state.get("route") == condition or bool(state.get(condition))


def _exec_node(node_id, state, iteration=1):
    before, started = dict(state), time.perf_counter()
    attrs = NODE_ATTRS.get(node_id, {})
    kind = attrs.get("kind", "tool")
    step = {"nodeId": node_id, "kind": kind, "iteration": iteration, "input": before, "status": "ok"}
    error = None
    next_state = dict(state)
    try:
        out = NODES[node_id](dict(state))
        if isinstance(out, dict):
            next_state = out
        step["output"] = out
        if kind == "guardrail" and isinstance(out, dict) and out.get("guardrail_passed") is False:
            rule = out.get("guardrail_rule") or attrs.get("rule") or node_id
            error = f"Guardrail failed ({rule}): {out.get('reason', 'blocked by policy')}"
            step.update(status="error", error=error)
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"
        step.update(status="error", output=None, error=error)
    step["durationMs"] = round((time.perf_counter() - started) * 1000, 2)
    return step, next_state, error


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
            iterations = {}
            max_total_steps = 200
            while queue and len(steps) < max_total_steps:
                node_id = queue.pop(0)
                if node_id not in NODES:
                    continue
                attrs = NODE_ATTRS.get(node_id, {})
                kind = attrs.get("kind", "tool")

                if kind == "loop":
                    limit = int(attrs.get("max_iterations", 10))
                    count = iterations.get(node_id, 0) + 1
                    if count > limit:
                        continue
                    iterations[node_id] = count
                    step, state, error = _exec_node(node_id, state, iteration=count)
                    steps.append(step)
                    if error:
                        break
                    # Loop continues to itself while not done and under limit; exits via outgoing edges when done or at limit
                    if not state.get("loop_done") and count < limit:
                        queue.insert(0, node_id)
                    else:
                        queue.extend(t for s, t, c in EDGES if s == node_id and t != node_id and _follows(c, state))
                    continue

                if node_id in visited:
                    continue
                visited.add(node_id)

                step, state, error = _exec_node(node_id, state, iteration=1)
                steps.append(step)
                if error:
                    break

                outgoing = [t for s, t, c in EDGES if s == node_id and _follows(c, state)]
                if kind == "parallel" and len(outgoing) > 1:
                    branch_states = []
                    with concurrent.futures.ThreadPoolExecutor(max_workers=len(outgoing)) as pool:
                        futs = [(t, pool.submit(_exec_node, t, dict(state), 1)) for t in outgoing if t in NODES]
                        for t, fut in futs:
                            b_step, b_state, b_err = fut.result()
                            visited.add(t)
                            steps.append(b_step)
                            branch_states.append(b_state)
                            if b_err and not error:
                                error = b_err
                    if error:
                        break
                    merged = dict(state)
                    for bs in branch_states:
                        merged.update(bs)
                    state = merged
                    # Enqueue downstream join targets once
                    seen_next = set()
                    for b_id in outgoing:
                        for s, t, c in EDGES:
                            if s == b_id and t not in visited and t not in seen_next and _follows(c, state):
                                seen_next.add(t)
                                queue.append(t)
                else:
                    queue.extend(outgoing)
        except Exception:
            error = traceback.format_exc(limit=3)
    sys.__stdout__.write(json.dumps({"steps": steps, "state": state, "error": error}, default=str))


if __name__ == "__main__":
    main()

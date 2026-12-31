import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ts from "typescript";
import {
  parseAgentGraphFromSource,
  syncAgentGraphToSource,
  writeAgentGraphToDisk,
} from "../dist/index.js";

function assertPythonParses(source) {
  const res = spawnSync("python3", ["-c", "import ast, sys; ast.parse(sys.stdin.read())"], {
    input: source,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `Python failed to parse:\n${res.stderr}\n--- SOURCE ---\n${source}`);
}

function assertTypeScriptParses(source) {
  const sf = ts.createSourceFile("agent.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const diagnostics = sf.parseDiagnostics ?? [];
  assert.equal(
    diagnostics.length,
    0,
    `TypeScript failed to parse: ${diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")).join("; ")}\n--- SOURCE ---\n${source}`
  );
}

describe("graph/sync lossless round-trip (#322)", () => {
  it("preserves multi-line edges and non-literal arguments in Python and produces valid Python", () => {
    const py = `LIMIT = 30

@aide.node(id="a", kind="tool", label="A", x=80, y=120, cache=True, tags=["x", "y"], meta={"k": 1, "ok": False}, timeout=LIMIT, backoff=LIMIT * 2, fn=make(1, 2))
def a(state):
    return state

@aide.node(
    id="b",
    kind="model",
    label="B",
    x=320,
    y=120,
    enabled=False,
)
def b(state):
    return state

def helper(agent):
    agent.connect(
        "user_only_a",
        "user_only_b",
    )

agent.connect(
    "a",  # source node
    "b",
    condition="ready",
)
`;
    const agent = { id: "demo", name: "Demo", entry: "agents/demo.py", runtime: "python" };
    const graph = parseAgentGraphFromSource(agent, py);

    assert.deepEqual(graph.nodes.map((n) => n.id), ["a", "b"]);
    assert.deepEqual(graph.edges, [{ from: "a", to: "b", condition: "ready" }]);

    const saved = syncAgentGraphToSource(graph, py);
    assertPythonParses(saved);

    // Non-literal arguments survive unchanged
    assert.ok(saved.includes("cache=True"));
    assert.ok(saved.includes('tags=["x", "y"]'));
    assert.ok(saved.includes('meta={"k": 1, "ok": False}'));
    assert.ok(saved.includes("timeout=LIMIT"));
    assert.ok(saved.includes("backoff=LIMIT * 2"));
    assert.ok(saved.includes("fn=make(1, 2)"));
    assert.ok(saved.includes("enabled=False"));

    // Indented user code is untouched
    assert.ok(saved.includes('def helper(agent):\n    agent.connect(\n        "user_only_a",\n        "user_only_b",\n    )'));

    // Re-parsing keeps the exact same nodes and edges
    const reparsed = parseAgentGraphFromSource(agent, saved);
    assert.deepEqual(
      reparsed.nodes.map((n) => ({ id: n.id, kind: n.kind, label: n.label, position: n.position })),
      graph.nodes.map((n) => ({ id: n.id, kind: n.kind, label: n.label, position: n.position }))
    );
    assert.deepEqual(reparsed.edges, graph.edges);
  });

  it("preserves multi-line edges and non-literal arguments in TypeScript and produces valid TypeScript", () => {
    const source = `const LIMIT = 30;
const shorthand = true;

aide.node({ id: "a", kind: "tool", label: "A", x: 80, y: 120, cache: true, tags: ["x"], meta: { retries: 2, ok: false }, timeout: LIMIT, calc: (n: number) => n + 1, shorthand }, async (state) => state);

aide.node(
  {
    id: "b",
    kind: "model",
    label: "B",
    x: 320,
    y: 120,
    extra: getConfig("prod"),
  },
  async (state) => state
);

agent.connect(
  "a", // source
  "b", /* target */
  "ready",
);
`;
    const agent = { id: "demo-ts", name: "Demo TS", entry: "agents/demo.ts", runtime: "typescript" };
    const graph = parseAgentGraphFromSource(agent, source);

    assert.deepEqual(graph.nodes.map((n) => n.id), ["a", "b"]);
    assert.deepEqual(graph.edges, [{ from: "a", to: "b", condition: "ready" }]);

    const saved = syncAgentGraphToSource(graph, source);
    assertTypeScriptParses(saved);

    assert.ok(saved.includes("cache: true"));
    assert.ok(saved.includes('tags: ["x"]'));
    assert.ok(saved.includes("meta: { retries: 2, ok: false }"));
    assert.ok(saved.includes("timeout: LIMIT"));
    assert.ok(saved.includes("calc: (n: number) => n + 1"));
    assert.ok(saved.includes("shorthand"));
    assert.ok(saved.includes('extra: getConfig("prod")'));

    const reparsed = parseAgentGraphFromSource(agent, saved);
    assert.deepEqual(
      reparsed.nodes.map((n) => ({ id: n.id, kind: n.kind, label: n.label, position: n.position })),
      graph.nodes.map((n) => ({ id: n.id, kind: n.kind, label: n.label, position: n.position }))
    );
    assert.deepEqual(reparsed.edges, graph.edges);
  });

  it("replaces multiple multi-line agent.connect calls cleanly without leaving stray lines", () => {
    const py = `@aide.node(id="a", kind="tool", label="A", x=80, y=120)
def a(state):
    return state

@aide.node(id="b", kind="tool", label="B", x=280, y=120)
def b(state):
    return state

@aide.node(id="c", kind="model", label="C", x=480, y=120)
def c(state):
    return state

agent.connect(
    "a",
    "b",
)

agent.connect(
    "b",
    "c",
    condition="done",
)
`;
    const agent = { id: "multi", name: "Multi", entry: "agents/multi.py", runtime: "python" };
    const graph = parseAgentGraphFromSource(agent, py);
    assert.deepEqual(graph.edges, [
      { from: "a", to: "b", condition: undefined },
      { from: "b", to: "c", condition: "done" },
    ]);

    const saved = syncAgentGraphToSource(graph, py);
    assertPythonParses(saved);
    const reparsed = parseAgentGraphFromSource(agent, saved);
    assert.deepEqual(reparsed.edges, graph.edges);
  });

  it("fails with file and line and leaves the file untouched when a managed statement cannot be read", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-sync-err-"));
    try {
      const cases = [
        {
          name: "unterminated Python agent.connect",
          entry: "agents/unterminated_edge.py",
          runtime: "python",
          expectedLine: 5,
          source: `@aide.node(id="a", kind="tool", label="A", x=80, y=120)
def a(state):
    return state

agent.connect(
    "a",
    "b",
`,
        },
        {
          name: "dynamic Python agent.connect arguments",
          entry: "agents/dynamic_edge.py",
          runtime: "python",
          expectedLine: 5,
          source: `@aide.node(id="a", kind="tool", label="A", x=80, y=120)
def a(state):
    return state

agent.connect(START_NODE, "b")
`,
        },
        {
          name: "unterminated Python @aide.node",
          entry: "agents/broken_node.py",
          runtime: "python",
          expectedLine: 2,
          source: `# comment
@aide.node(id="a", kind="tool", label="A"
def a(state):
    return state
`,
        },
        {
          name: "trailing code after agent.connect",
          entry: "agents/trailing_edge.py",
          runtime: "python",
          expectedLine: 5,
          source: `@aide.node(id="a", kind="tool", label="A", x=80, y=120)
def a(state):
    return state

agent.connect("a", "b"); do_something()
`,
        },
        {
          name: "non-object-literal TypeScript aide.node",
          entry: "agents/dynamic_node.ts",
          runtime: "typescript",
          expectedLine: 3,
          source: `const CONFIG = { id: "a", kind: "tool", label: "A", x: 0, y: 0 };

aide.node(CONFIG, async (s) => s);
`,
        },
        {
          name: "unterminated TypeScript agent.connect",
          entry: "agents/broken_edge.ts",
          runtime: "typescript",
          expectedLine: 3,
          source: `aide.node({ id: "a", kind: "tool", label: "A", x: 80, y: 120 }, async (s) => s);

agent.connect(
  "a",
  "b"
`,
        },
      ];

      for (const tc of cases) {
        const absPath = path.join(dir, tc.entry);
        fs.mkdirSync(path.dirname(absPath), { recursive: true });
        fs.writeFileSync(absPath, tc.source, "utf8");

        const graph = {
          agentId: "demo",
          entryFile: tc.entry,
          runtime: tc.runtime,
          nodes: [],
          edges: [],
        };

        assert.throws(
          () => writeAgentGraphToDisk(dir, graph),
          (err) => {
            assert.ok(err instanceof Error, `${tc.name}: expected Error`);
            assert.ok(
              err.message.includes(`${tc.entry}:${tc.expectedLine}`),
              `${tc.name}: expected error message to include "${tc.entry}:${tc.expectedLine}", got: ${err.message}`
            );
            return true;
          },
          `${tc.name}: expected writeAgentGraphToDisk to throw`
        );

        // File on disk must remain byte-for-byte untouched
        assert.equal(fs.readFileSync(absPath, "utf8"), tc.source, `${tc.name}: file was modified on failed save`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

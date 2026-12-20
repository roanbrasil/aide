import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAgentGraph } from "../packages/core/dist/index.js";

const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-test-"));
try {
  fs.writeFileSync(path.join(rootDir, ".env"), "private");
  process.env.AIDE_HOST_TEST = "private";
  for (const runtime of ["python", "typescript"]) {
    const entry = runtime === "python" ? "check.py" : "check.ts";
    const project = {
      rootDir,
      manifest: { agents: [{ id: "check", entry, runtime }] },
    };
    fs.writeFileSync(
      path.join(rootDir, entry),
      runtime === "python"
        ? `
@aide.node(id="check")
def check(state):
    import os
    assert os.getuid() == 65534
    assert "NoNewPrivs:\\t1" in open("/proc/self/status").read()
    assert "AIDE_HOST_TEST" not in os.environ
    assert not os.path.exists(".env")
    assert not open("/proc/net/route").read().splitlines()[1:]
    assert os.statvfs(".").f_flag & os.ST_RDONLY
    print("hello 界")
    return state
`
        : `
aide.node({ id: "check" }, async (state: any) => {
  console.log("hello 界");
  return state;
});`,
    );
    let logs = "";
    const result = await runAgentGraph(project, "check", { ok: true }, 30000, {
      sandbox: true,
      onLog: (text) => (logs += text),
    });
    assert.equal(result.status, "completed", JSON.stringify(result));
    assert.equal(result.state.ok, true);
    assert.match(logs, /hello 界/);
    console.log(runtime, "Docker graph passed");
  }
} finally {
  fs.rmSync(rootDir, { recursive: true, force: true });
}

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  NotebookKernel,
  probeNotebookRuntimes,
  sanitizeNotebookHtml,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

test("#48 NotebookKernel interrupts long cells preserving state, sanitizes rich HTML & probes runtimes", async () => {
  // Sanitizer strips dangerous tags/handlers while preserving DataFrame HTML tables
  const clean = sanitizeNotebookHtml(
    '<table><tr><td onclick="evil()">ok</td></tr></table><script>alert(1)</script><a href="javascript:alert(2)">x</a>'
  );
  assert.match(clean, /<table>/);
  assert.doesNotMatch(clean, /<script|onclick|javascript:/i);

  const runtimes = probeNotebookRuntimes();
  assert.equal(typeof runtimes.python, "boolean");
  assert.equal(typeof runtimes.evcxr, "boolean");
  assert.equal(typeof runtimes.jupyter, "boolean");
  // Interrupting a running cell uses SIGINT, which Windows cannot deliver to a child process.
  if (!runtimes.python || process.platform === "win32") return;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-nb-int-"));
  const kernel = new NotebookKernel(tmp);
  try {
    const setup = await kernel.execute("import time\nx = 42\n");
    assert.equal(setup.ok, true);

    // Rich _repr_html_ output is captured and sanitized
    const htmlCell = await kernel.execute(
      `class Box:\n    def _repr_html_(self):\n        return "<table><tr><td>v</td></tr></table><script>bad()</script>"\nBox()`
    );
    assert.equal(htmlCell.ok, true);
    assert.match(htmlCell.html ?? "", /<table>/);
    assert.doesNotMatch(htmlCell.html ?? "", /<script/);

    // Long cell interrupted via SIGINT without losing variable `x`
    const longPromise = kernel.execute("time.sleep(10)");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(kernel.interrupt(), true);
    const interrupted = await longPromise;
    assert.equal(interrupted.ok, false);
    assert.equal(interrupted.interrupted, true);

    const after = await kernel.execute("x * 2");
    assert.equal(after.ok, true);
    assert.equal(after.result, "84");
  } finally {
    kernel.restart();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("#25 VS Code extension bundles all JSON schemas locally and defines .vscodeignore", () => {
  const extDir = path.join(REPO_ROOT, "packages", "vscode-extension");
  const pkg = JSON.parse(fs.readFileSync(path.join(extDir, "package.json"), "utf8"));
  assert.ok(fs.existsSync(path.join(extDir, ".vscodeignore")));
  assert.ok(pkg.contributes.jsonValidation.length >= 8);
  for (const entry of pkg.contributes.jsonValidation) {
    assert.ok(entry.url.startsWith("./schemas/"), `Expected local schema URL, got ${entry.url}`);
    assert.ok(fs.existsSync(path.join(extDir, entry.url)), `Missing bundled schema ${entry.url}`);
  }
});

test("#26 docs/status.md exists and is registered in mkdocs.yml", () => {
  const statusPath = path.join(REPO_ROOT, "docs", "status.md");
  assert.ok(fs.existsSync(statusPath));
  const statusDoc = fs.readFileSync(statusPath, "utf8");
  assert.match(statusDoc, /Reality Matrix/);
  const mkdocs = fs.readFileSync(path.join(REPO_ROOT, "mkdocs.yml"), "utf8");
  assert.match(mkdocs, /status\.md/);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

test("Studio gitPanel supports fileHistory, diff, stage, unstage & restore (discard changes) on real Git repo", async () => {
  const { gitPanel } = await import(pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/git.js")).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-git-ctx-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["config", "user.email", "test@aide.dev"], { cwd: dir });
    execFileSync("git", ["config", "user.name", "AIDE Test"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "hello.txt"), "v1\n", "utf8");
    execFileSync("git", ["add", "hello.txt"], { cwd: dir });
    execFileSync("git", ["commit", "-q", "-m", "initial commit"], { cwd: dir });

    // File history returns real commit
    const hist = await gitPanel(dir, { action: "fileHistory", file: "hello.txt" });
    assert.equal(hist.file, "hello.txt");
    assert.equal(hist.history.length, 1);
    assert.equal(hist.history[0][3], "initial commit");

    // Edit file, inspect diff, stage, unstage, then restore (discard)
    fs.writeFileSync(path.join(dir, "hello.txt"), "v2 edited\n", "utf8");
    let st = await gitPanel(dir, { action: "status" });
    const diff = await gitPanel(dir, { action: "diff", file: "hello.txt", revision: st.revision });
    assert.match(diff.diff, /\+v2 edited/);

    await gitPanel(dir, { action: "stage", file: "hello.txt", revision: st.revision });
    st = await gitPanel(dir, { action: "status" });
    assert.equal(st.files[0].index, "M");

    await gitPanel(dir, { action: "unstage", file: "hello.txt", revision: st.revision });
    st = await gitPanel(dir, { action: "status" });
    assert.equal(st.files[0].index, " ");

    await gitPanel(dir, { action: "restore", file: "hello.txt", revision: st.revision });
    // Git for Windows checks files out with CRLF (core.autocrlf), so compare the text, not the line ending.
    assert.equal(fs.readFileSync(path.join(dir, "hello.txt"), "utf8").replace(/\r\n/g, "\n"), "v1\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Studio right-click context menu includes Git and IntelliJ/VS Code actions", () => {
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/app.js"), "utf8");
  for (const label of [
    "Git: Open Panel",
    "Git: Diff Changes",
    "Git: Stage File",
    "Git: Unstage File",
    "Git: File History",
    "Git: Discard Changes…",
    "Git: Commit…",
    "Open in Terminal",
    "Validate Project",
    "Check Policies",
    "Open Coworker & Hub",
  ]) {
    assert.ok(appJs.includes(label), `Missing context menu item: ${label}`);
  }
  assert.doesNotMatch(appJs, /commands\.validate\(|setWorkspace\(/);
});

test("Desktop main.ts persists On Startup preference (Show Welcome / Reopen Last Project)", () => {
  const mainTs = fs.readFileSync(path.join(REPO_ROOT, "packages/desktop/src/main.ts"), "utf8");
  assert.match(mainTs, /startupMode/);
  assert.match(mainTs, /Show Welcome Window/);
  assert.match(mainTs, /Reopen Last Project/);
  assert.match(mainTs, /On Startup/);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startStudioServer } from "../packages/studio/dist/server.js";

const root = mkdtempSync(join(tmpdir(), "aide-git-"));
const projectDir = join(root, "project");
const remote = join(root, "origin.git");
const peer = join(root, "peer");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
function identity(dir) {
  git(dir, "config", "user.name", "Panel Test");
  git(dir, "config", "user.email", "test@example.invalid");
}
let studio;
try {
  cpSync("examples/insurance-claims-agent", projectDir, { recursive: true, filter: p => !p.endsWith(".aide") });
  writeFileSync(join(projectDir, ".gitignore"), ".aide/\n");
  git(root, "init", "--bare", remote);
  git(projectDir, "init", "-b", "main");
  identity(projectDir);
  git(projectDir, "remote", "add", "origin", remote);
  studio = await startStudioServer({ projectDir, host: "127.0.0.1", port: 0 });
  const url = new URL(studio.url);
  async function post(body, token = url.hash.slice(7)) {
    const response = await fetch(url.origin + "/api/git/panel", {
      method: "POST", headers: { "X-Aide-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }
  const status = () => post({ action: "status" });
  const action = async (action, opts = {}) => post({ action, revision: (await status()).revision, ...opts });
  await assert.rejects(post({ action: "status" }, "bad"), /token/);
  await assert.rejects(action("fetch"), /open network/);
  await assert.rejects(action("stage", { file: "../outside" }), /changed file/);
  await assert.rejects(action("create", { branch: "--help" }), /branch/);
  const manifest = join(projectDir, "aide.yaml");
  writeFileSync(manifest, readFileSync(manifest, "utf8").replace("mode: closed", "mode: open"));
  await action("stage", { file: "README.md" });
  await action("unstage", { file: "README.md" });
  git(projectDir, "add", ".");
  await action("commit", { message: "Initial project" });
  await action("push");
  await action("create", { branch: "feature/test" });
  const file = "file with spaces.md";
  writeFileSync(join(projectDir, file), "first\n");
  const before = await status();
  await action("stage", { file });
  await assert.rejects(post({ action: "commit", message: "stale", revision: before.revision }), /changed/);
  assert.match((await action("diff", { file, staged: true })).diff, /\+first/);
  await action("commit", { message: "Add file" });
  await action("push");
  git(root, "clone", "-b", "feature/test", remote, peer);
  identity(peer);
  const publish = text => {
    writeFileSync(join(peer, file), text);
    git(peer, "commit", "-am", text);
    git(peer, "push");
  };
  publish("second");
  await action("fetch");
  await action("pull");
  assert.equal(readFileSync(join(projectDir, file), "utf8"), "second");
  publish("third");
  writeFileSync(join(projectDir, file), "local");
  await assert.rejects(action("switch", { branch: "main" }), /clean worktree/);
  await action("stage", { file });
  await action("commit", { message: "Local change" });
  await assert.rejects(action("push"));
  await assert.rejects(action("pull"));
  assert.equal(readFileSync(join(projectDir, file), "utf8"), "local");
  assert.equal(git(remote, "rev-parse", "refs/heads/feature/test"), git(peer, "rev-parse", "HEAD"));
  await action("switch", { branch: "main" });
  assert.equal((await status()).current, "main");
  git(peer, "push", "origin", "HEAD:refs/heads/peer-only");
  await action("fetch");
  assert.ok((await status()).tracking.includes("peer-only"));
  await action("switch", { branch: "peer-only" });
  assert.equal((await status()).current, "peer-only");
  console.log("Studio Git panel passed with independent local clones.");
} finally {
  studio?.server.close();
  rmSync(root, { recursive: true, force: true });
}

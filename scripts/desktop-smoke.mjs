#!/usr/bin/env node
/**
 * Desktop smoke test: starts the real Electron app and drives it over the Chromium debugging protocol.
 * Usage: ELECTRON=/path/to/electron node --experimental-websocket scripts/desktop-smoke.mjs
 * Needs a display (use xvfb-run on a server). It never touches the real user profile.
 */
import { spawn, execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electron = process.env.ELECTRON ?? path.join(root, "packages/desktop/node_modules/.bin/electron");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-desktop-smoke-"));
const userData = path.join(tmp, "profile");
const other = path.join(tmp, "other-project");
execFileSync("node", [path.join(root, "packages/cli/dist/index.js"), "init", other, "--template", "empty"], { stdio: "ignore" });
// A project that was opened before, so "Open recent" can be used without a native dialog.
fs.mkdirSync(userData, { recursive: true });
fs.writeFileSync(path.join(userData, "recent.json"), JSON.stringify([other]));

const port = 9300 + Math.floor(Math.random() * 500);
// ELECTRON_APP points at another app folder (for example an installed copy to be checked before it replaces the real one).
const appDir = process.env.ELECTRON_APP ?? path.join(root, "packages/desktop");
const app = spawn(electron, [appDir, "--no-sandbox", `--user-data-dir=${userData}`, `--remote-debugging-port=${port}`], {
  stdio: "ignore",
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pages = async () => {
  try {
    return (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((p) => p.type === "page");
  } catch {
    return [];
  }
};
async function waitFor(fn, what, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}`);
}
async function evaluate(page, expression) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
  const result = await new Promise((res) => {
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.id === 1) res(d.result);
    };
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  ws.close();
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + " " + (result.exceptionDetails.exception?.description ?? ""));
  return result.result.value;
}

async function clickRow(page, name) {
  const names = await evaluate(page, `(() => { const rows = [...document.querySelectorAll('.tree-row')]; const r = rows.find((x) => x.querySelector('.name')?.textContent === ${JSON.stringify(name)}); if (r) { r.click(); return null; } return rows.map((x) => x.querySelector('.name')?.textContent); })()`);
  if (names) throw new Error(`Tree row "${name}" not found. Rows: ${names.join(", ")}`);
}
let failed = null;
try {
  // 1. No project: welcome window, no project UI.
  const welcome = await waitFor(async () => (await pages()).find((p) => p.url.startsWith("file:")), "the welcome window");
  await waitFor(async () => evaluate(welcome, "document.querySelector('h1')?.textContent").catch(() => null), "the welcome page to render");
  assert.equal(await evaluate(welcome, "document.querySelector('h1').textContent"), "AIDE");
  await waitFor(() => evaluate(welcome, "document.querySelectorAll('.card').length >= 5"), "at least five template cards");
  assert.equal(await evaluate(welcome, "!!document.querySelector('#toolbar')"), false, "no Build/Evals/Guard/Ship before a project is open");
  await waitFor(async () => (await evaluate(welcome, "document.querySelectorAll('.recent').length")) === 1, "the recent project list");

  // 2. Open the sample: the welcome window becomes the project window.
  await evaluate(welcome, "document.getElementById('sample').click()");
  const studio = await waitFor(async () => (await pages()).find((p) => p.url.startsWith("http://127.0.0.1:")), "the sample project window");
  await waitFor(async () => evaluate(studio, "!!document.querySelector('.brand img') && !!document.querySelector('.tree-row.root')").catch(() => false), "the toolbar and the project tree");
  assert.equal(await evaluate(studio, "document.querySelector('.brand span').textContent"), "AIDE");
  assert.equal(await evaluate(studio, "document.querySelector('.tree-row.root .name').textContent"), "insurance-claims-agent");

  await waitFor(async () => evaluate(studio, "document.querySelectorAll('#build-bar button').length > 2").catch(() => false), "the Build bar");
  assert.equal(await evaluate(studio, "typeof window.aideDesktop.onGitMenu"), "function");
  await evaluate(studio, "[...document.querySelectorAll('#menubar button')].find(b => b.textContent === 'Git').click()");
  assert.equal(await evaluate(studio, "Array.from(document.querySelectorAll('[role=menuitem]'), b => b.textContent).join('|')"),
    "Changes and history|Commit…|Create branch…|Switch branch…|Fetch|Pull|Push");
  await evaluate(studio, "document.querySelector('[role=menuitem]').click()");
  await waitFor(async () => evaluate(studio, "!!document.querySelector('.git-panel[open]')"), "Git tool window");
  await evaluate(studio, "document.querySelector('.git-panel').close()");

  await waitFor(() => evaluate(studio, "document.querySelectorAll('#toolbar #collab-bar').length === 1"), "collaboration controls after toolbar redraw");
  await evaluate(studio, "document.querySelector('#collab-bar button[title*=DVR]').click()");
  await waitFor(() => evaluate(studio, "!!document.getElementById('aide-dvr-modal')"), "Session DVR dialog");
  await evaluate(studio, "[...document.querySelectorAll('#aide-dvr-modal button')].find(b => b.textContent.includes('Close')).click()");

  // 3. Every view keeps the logo and the project tree; files open without errors.
  for (const view of ["Split", "Code", "Visual"]) {
    await evaluate(studio, `[...document.querySelectorAll('#build-bar button')].find((b) => b.textContent.trim() === '${view}').click()`);
    await sleep(400);
    assert.ok(await evaluate(studio, "!!document.querySelector('.brand img')"), `${view}: logo`);
    assert.ok(await evaluate(studio, "!!document.querySelector('.tree-row.root')"), `${view}: project root in the tree`);
  }
  for (const name of ["claims_agent.py", "claim-record.yaml", "claims.yaml"]) {
    await evaluate(studio, "[...document.querySelectorAll('#build-bar button')].find((b) => b.textContent.trim() === 'Code').click()");
    // Expand the folder only when the file is not visible yet.
    const folder = { "claim-record.yaml": "contracts", "claims.yaml": "evals" }[name];
    if (folder && !(await evaluate(studio, `[...document.querySelectorAll('.tree-row .name')].some((n) => n.textContent === ${JSON.stringify(name)})`))) await clickRow(studio, folder);
    await sleep(300);
    await clickRow(studio, name);
    await waitFor(async () => (await evaluate(studio, "document.querySelector('.tab, #tabs .on, .editor-tab')?.textContent ?? document.getElementById('build-bar').textContent")) !== null, `${name} tab`);
    await sleep(500);
    const toast = await evaluate(studio, "[...document.querySelectorAll('.toast')].map((t) => t.textContent).join('|')");
    assert.ok(!/failed to fetch|error|http 4|http 5/i.test(toast), `${name} opened with an error toast: ${toast}`);
    const status = await evaluate(studio, "document.body.innerText");
    assert.ok(status.includes(name), `${name} is open in the editor`);
  }

  // 4. One project per window: the same project is focused, another project opens a second window.
  const before = (await pages()).length;
  await evaluate(studio, "window.aideDesktop.openSample()");
  await sleep(1500);
  assert.equal((await pages()).length, before, "opening the same project again does not open a new window");
  await evaluate(studio, `window.aideDesktop.openRecent(${JSON.stringify(other)})`);
  await waitFor(async () => (await pages()).length === before + 1, "a second window for the other project");
  const second = (await pages()).find((p) => p.id !== studio.id && p.url.startsWith("http://127.0.0.1:"));
  await waitFor(async () => evaluate(second, "document.querySelector('.tree-row.root .name')?.textContent").catch(() => null), "the second project tree");
  assert.equal(await evaluate(second, "document.querySelector('.tree-row.root .name').textContent"), "other-project");
  assert.equal(await evaluate(studio, "document.querySelector('.tree-row.root .name').textContent"), "insurance-claims-agent", "the first window kept its project");
  console.log("Desktop smoke test passed");
} catch (err) {
  failed = err;
  console.error("Desktop smoke test FAILED:", err.message);
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    await new Promise(resolve => {
      const timeout = setTimeout(() => app.kill("SIGKILL"), 5000);
      app.once("close", () => { clearTimeout(timeout); resolve(); });
      app.kill();
    });
  }
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
process.exit(failed ? 1 : 0);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");

test("Studio Coworker & Enterprise Hub UI is pure-DOM XSS-safe and wired in app.js", () => {
  const coworkerJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/coworker.js"), "utf8");
  assert.match(coworkerJs, /export async function coworkerPage/);
  assert.match(coworkerJs, /\/api\/coworker\/run/);
  assert.match(coworkerJs, /\/api\/integrations\/hub/);
  assert.match(coworkerJs, /\/api\/notebook\/runtimes/);
  assert.doesNotMatch(coworkerJs, /innerHTML|outerHTML|document\.write/);

  const appJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/app.js"), "utf8");
  assert.match(appJs, /import \{ coworkerPage \} from "\.\/coworker\.js"/);
  assert.match(appJs, /coworker:\s*coworkerPage/);
});

test("#87 Brand Kit includes monochrome SVG mark and documented color tokens", () => {
  const mono = fs.readFileSync(path.join(REPO_ROOT, "assets/aide-mark-mono.svg"), "utf8");
  assert.match(mono, /currentColor/);
  const brand = fs.readFileSync(path.join(REPO_ROOT, "assets/BRAND.md"), "utf8");
  assert.match(brand, /#0b1020/);
  assert.match(brand, /#f2c14e/);
  assert.match(brand, /#4f8cff/);
});

test("Desktop prepare-bundle.mjs includes bpmn-js & monaco-editor cleanly", () => {
  const prep = fs.readFileSync(path.join(REPO_ROOT, "packages/desktop/scripts/prepare-bundle.mjs"), "utf8");
  assert.match(prep, /bpmn-js/);
  assert.match(prep, /monaco-editor/);
  const runtimeCopies = prep.match(/packages\/core\/runtime/g) ?? [];
  assert.equal(runtimeCopies.length, 1);
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packages = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKIP = new Set(["node_modules", "dist", "vendor", "test"]);

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(ts|js|mjs|cjs|html)$/.test(entry.name) && !entry.name.includes(".test.") ? [full] : [];
  });
}

test("a core function without callers is marked @experimental, and only then", () => {
  const uses = new Map();
  const files = sources(packages).map((file) => ({ file, text: fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") }));
  for (const { text } of files) {
    const code = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    for (const word of code.match(/\w+/g) ?? []) uses.set(word, (uses.get(word) ?? 0) + 1);
  }
  const unmarked = [];
  const outdated = [];
  for (const { file, text } of files) {
    if (!file.startsWith(path.join(packages, "core", "src") + path.sep)) continue;
    for (const match of text.matchAll(/((?:\/\*\*(?:(?!\*\/)[\s\S])*\*\/\n)?)export (?:async )?function (\w+)/g)) {
      const marked = match[1].includes("@experimental");
      const unused = uses.get(match[2]) === 1;
      if (unused && !marked) unmarked.push(match[2]);
      if (!unused && marked) outdated.push(match[2]);
    }
  }
  assert.deepEqual(unmarked, [], "Use these functions, remove them, or mark them @experimental");
  assert.deepEqual(outdated, [], "These functions are used now: remove the @experimental tag");
});

// Runs the core test files. The shell does not expand `test/*.test.mjs` on Windows with Node 20,
// so the list is built here and passed to `node --test` explicitly.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const files = [
  join(here, "dist", "core.test.js"),
  ...readdirSync(join(here, "test"))
    .filter((name) => name.endsWith(".test.mjs"))
    .sort()
    .map((name) => join(here, "test", name)),
];
const run = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(run.status ?? 1);

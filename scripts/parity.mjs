// Runs the Node and Rust CLIs on the same projects and fails on any difference.
// Usage: node scripts/parity.mjs [path-to-rust-binary]
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rust = path.resolve(process.argv[2] ?? path.join(root, "target/debug/aide"));
const node = path.join(root, "packages/cli/dist/index.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-parity-"));

/** A copy of the sample with problems, so failures are compared too. */
function broken(name, change) {
  const dir = path.join(tmp, name);
  fs.cpSync(path.join(root, "examples/insurance-claims-agent"), dir, { recursive: true });
  change(dir);
  return dir;
}
const edit = (dir, file, from, to) => {
  const full = path.join(dir, file);
  const text = fs.readFileSync(full, "utf8");
  if (!text.includes(from)) throw new Error(`${file} no longer contains ${from}`);
  fs.writeFileSync(full, text.replace(from, to));
};

const projects = [
  ...fs.readdirSync(path.join(root, "examples")).map((n) => path.join(root, "examples", n)),
  broken("violations", (dir) => {
    fs.appendFileSync(path.join(dir, "agents/claims_agent.py"), '\n# contato: "ção" 123-45-6789\n');
    edit(dir, "aide.yaml", "mode: closed", "mode: open");
    edit(dir, "agents/claims_agent.py", 'tool="', 'tool="not_allowed_');
    fs.rmSync(path.join(dir, "evals/claims.yaml"));
  }),
  broken("invalid", (dir) => edit(dir, "aide.yaml", "apiVersion: aide/v1", "apiVersion: aide/v9")),
];

// Wording of schema errors differs between validators; compare where they point.
const normalise = (command, out) =>
  command === "validate"
    ? { ...out, issues: [...new Set(out.issues.map((i) => `${i.file} ${i.severity} ${i.message.split(" ")[0]}`))].sort() }
    : out;

let failures = 0;
for (const project of projects) {
  for (const command of ["validate", "policy check", "graph inspect"]) {
    const args = [...command.split(" "), "--json", "--project", project];
    const a = spawnSync(process.execPath, [node, ...args], { encoding: "utf8" });
    const b = spawnSync(rust, args, { encoding: "utf8" });
    let same = false;
    try {
      same = a.status === b.status && isDeepStrictEqual(normalise(command, JSON.parse(a.stdout)), normalise(command, JSON.parse(b.stdout)));
    } catch {
      // one of them did not print JSON
    }
    if (!same) {
      failures++;
      console.log(`DIFF ${command} ${path.basename(project)} (exit ${a.status} / ${b.status})`);
      console.log(`  node: ${(a.stdout || a.stderr).slice(0, 600)}\n  rust: ${(b.stdout || b.stderr).slice(0, 600)}`);
    }
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `${failures} difference(s)` : `Parity OK: ${projects.length} projects, 3 commands each`);
process.exit(failures ? 1 : 0);

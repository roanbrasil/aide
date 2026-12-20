import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(desktopDir, "../..");
const vendorDir = path.join(desktopDir, "vendor");

fs.rmSync(vendorDir, { recursive: true, force: true });
fs.mkdirSync(vendorDir, { recursive: true });

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".aide") continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

// Bundle compiled @aide-ide/core and @aide-ide/studio into vendor/node_modules/@aide-ide/
const scopeDir = path.join(vendorDir, "node_modules", "@aide-ide");
copyDir(path.join(repoRoot, "packages/core/dist"), path.join(scopeDir, "core/dist"));
copyDir(path.join(repoRoot, "packages/core/schemas"), path.join(scopeDir, "core/schemas"));
copyDir(path.join(repoRoot, "packages/core/runtime"), path.join(scopeDir, "core/runtime"));
copyDir(path.join(repoRoot, "packages/core/runtime"), path.join(scopeDir, "core/runtime"));
fs.copyFileSync(path.join(repoRoot, "packages/core/package.json"), path.join(scopeDir, "core/package.json"));

copyDir(path.join(repoRoot, "packages/studio/dist"), path.join(scopeDir, "studio/dist"));
copyDir(path.join(repoRoot, "packages/studio/public"), path.join(scopeDir, "studio/public"));
fs.copyFileSync(path.join(repoRoot, "packages/studio/package.json"), path.join(scopeDir, "studio/package.json"));

const monaco = path.join(repoRoot, "node_modules/monaco-editor");
fs.cpSync(path.join(monaco, "min"), path.join(vendorDir, "node_modules/monaco-editor/min"), { recursive: true });
fs.copyFileSync(path.join(monaco, "package.json"), path.join(vendorDir, "node_modules/monaco-editor/package.json"));

const bpmn = path.join(repoRoot, "node_modules/bpmn-js");
const modeler = path.join(vendorDir, "node_modules/bpmn-js");
for (const asset of ["dist/assets", "dist/bpmn-modeler.production.min.js", "package.json", "LICENSE"]) {
  fs.cpSync(path.join(bpmn, asset), path.join(modeler, asset), { recursive: true });
}

console.log("Prepared self-contained desktop vendor bundle at", vendorDir);

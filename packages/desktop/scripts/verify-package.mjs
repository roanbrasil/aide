// Run the packaged Electron runtime on its native runner without opening a window.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const { arch, platform } = process;
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const suffix = arch === "x64" ? "" : "-" + arch;
const format = {
  linux: ["linux", "linux" + suffix + "-unpacked", "aide", [".deb", ".AppImage"]],
  darwin: ["mac", "mac" + suffix + "/AIDE.app/Contents", "MacOS/AIDE", [".zip", ".dmg"]],
  win32: ["win", "win" + suffix + "-unpacked", "AIDE.exe", ["-nsis.exe", "-portable.exe"]],
};
const [os, folder, binary, endings] = format[platform];
const root = path.resolve("release", folder);
for (const ending of endings) {
  // Electron Builder uses the package format's native Linux architecture labels.
  const label = platform === "linux" && arch === "x64"
    ? (ending === ".deb" ? "amd64" : "x86_64")
    : arch;
  const file = path.join("release", "AIDE-" + version + "-" + os + "-" + label + ending);
  assert.ok(statSync(file).size > 0, "Empty installer " + file);
}
const app = path.join(root, platform === "darwin" ? "Resources" : "resources", "app");
for (const file of ["dist/main.js", "welcome/welcome.html", "vendor/node_modules/@aide-ide/studio/dist/server.js",
  "vendor/node_modules/@aide-ide/core/dist/index.js", "vendor/node_modules/@aide-ide/studio/public/index.html"]) {
  assert.ok(statSync(path.join(app, file)).size > 0, "Missing application file " + file);
}
const runtime = execFileSync(path.join(root, binary), ["-p", "process.platform + '/' + process.arch"], {
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  encoding: "utf8",
  timeout: 30000,
}).trim();
assert.equal(runtime, platform + "/" + arch);
console.log("Verified both installers, bundled Studio files and runtime for", runtime);

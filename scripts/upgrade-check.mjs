// Only for ephemeral hosted runners. Never tag, sign or upload this test build.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(process.env.RUNNER_ARCH.toLowerCase(), process.arch);
const work = mkdtempSync(join(tmpdir(), "upgrade-"));
const desktop = resolve("packages/desktop");
const platform = process.platform;
const arch = process.arch;
const suffix = platform === "linux" ? "linux-" + (arch === "x64" ? "amd64" : arch) + ".deb"
  : platform === "win32" ? "win-" + arch + "-nsis.exe" : "mac-" + arch + ".zip";
const file = "AIDE-0.9.0-" + suffix;
const baseline = join(work, file);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: "inherit", timeout: 480000, ...opts });
const digests =
{
  "AIDE-0.9.0-linux-amd64.deb": "8c339d74eff36e13c4749aa266313b4e74c45c63a274e031fdfb9cf6a32f0b80",
  "AIDE-0.9.0-linux-arm64.deb": "433acc7f4b7432a192572c8cb39579669fc7f64fa00a014c854551851a2ce288",
  "AIDE-0.9.0-mac-arm64.zip": "420c1e1270b938e3a2fe19a075bad079cd332043c94a4844cd696b9ce6a3e357",
  "AIDE-0.9.0-mac-x64.zip": "f2c9f6bad2bc62b3256efa161a50ea00f39ce1f029f582464017dcd9db7884b4",
  "AIDE-0.9.0-win-arm64-nsis.exe": "5ee315e20494a137818d3c8dbb239ef0416caa2cbfbe7da349c9c2656ad31982",
  "AIDE-0.9.0-win-x64-nsis.exe": "0153a41db7306a2f797450d2da3fb14b8947077cdce44b065b6bcadc4562f73a"
};
run("curl", ["-fLsS", "--retry", "3", "-o", baseline,
  "https://github.com/roanbrasil/aide/releases/download/v0.9.0/" + file]);
assert.equal(createHash("sha256").update(readFileSync(baseline)).digest("hex"), digests[file]);
const installRoot = join(work, "installed");
const executable = platform === "linux" ? "/opt/AIDE/aide" : platform === "darwin"
  ? join(installRoot, "AIDE.app/Contents/MacOS/AIDE") : join(installRoot, "AIDE.exe");
const manifest = platform === "linux" ? "/opt/AIDE/resources/app/package.json" : platform === "darwin"
  ? join(installRoot, "AIDE.app/Contents/Resources/app/package.json") : join(installRoot, "resources/app/package.json");
function install(path, version) {
  if (platform === "linux") run("sudo", ["apt-get", "install", "-y", path]);
  else if (platform === "darwin") run("ditto", ["-x", "-k", path, installRoot]);
  else run(path, ["/S", "/D=" + installRoot]);
  assert.ok(existsSync(executable), executable);
  assert.equal(JSON.parse(readFileSync(manifest, "utf8")).version, version);
  const result = execFileSync(executable, ["-p", "process.platform + '/' + process.arch"], {
    encoding: "utf8", timeout: 30000, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  assert.equal(result.trim(), platform + "/" + arch);
  console.log("Installed and started", version, result.trim());
}
install(baseline, "0.9.0");
const candidate = "0.9.1";
const pkg = join(desktop, "package.json");
const original = readFileSync(pkg, "utf8");
try {
  writeFileSync(pkg, JSON.stringify({ ...JSON.parse(original), version: candidate }));
  const script = {linux:"dist:linux",darwin:"dist:mac",win32:"dist:win"}[platform];
  run("npm", ["run", script, "--", "--" + arch], {cwd:desktop, shell:platform === "win32"});
  install(join(desktop, "release", "AIDE-" + candidate + "-" + suffix), candidate);
} finally {
  writeFileSync(pkg, original);
}

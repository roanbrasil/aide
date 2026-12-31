import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SecretStore, SecretVaultUnreadableError } from "../dist/index.js";

function withVault(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-vault-safety-"));
  const warn = console.error;
  console.error = () => {};
  try {
    fn(path.join(dir, "secrets.enc.json"), dir);
  } finally {
    console.error = warn;
    delete process.env.AIDE_VAULT_HOST;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Writes a vault as another host would have. */
function writeAsHost(file, host, map) {
  const key = crypto.createHash("sha256").update(`${host}|${os.userInfo().username}|aide-secret-vault-v1`).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(map), "utf8"), cipher.final()]).toString("hex");
  fs.writeFileSync(file, JSON.stringify({ version: 1, iv: iv.toString("hex"), tag: cipher.getAuthTag().toString("hex"), data }));
}

test("an unreadable vault is never overwritten", () => {
  for (const damage of [() => "", () => "{", (t) => JSON.stringify({ ...JSON.parse(t), tag: "00".repeat(16) }), () => "null"]) {
    withVault((file) => {
      const store = new SecretStore(file);
      store.setSecret("A_KEY", "value-a");
      const damaged = damage(fs.readFileSync(file, "utf8"));
      fs.writeFileSync(file, damaged);
      assert.throws(() => store.setSecret("B_KEY", "value-b"), SecretVaultUnreadableError);
      assert.throws(() => store.deleteSecret("A_KEY"), SecretVaultUnreadableError);
      assert.equal(fs.readFileSync(file, "utf8"), damaged);
      assert.equal(store.resolveSecret("A_KEY"), undefined);
      assert.deepEqual(store.getAllSecretValues(), []);
    });
  }
});

test("AIDE_VAULT_HOST recovers a vault after a host rename and the next save re-encrypts it", () => {
  withVault((file) => {
    writeAsHost(file, "old-host-name", { default: { OLD_KEY: "old-value" } });
    const store = new SecretStore(file);
    assert.throws(() => store.setSecret("NEW_KEY", "new-value"), /AIDE_VAULT_HOST/);
    process.env.AIDE_VAULT_HOST = "old-host-name";
    store.setSecret("NEW_KEY", "new-value");
    delete process.env.AIDE_VAULT_HOST;
    assert.equal(store.resolveSecret("OLD_KEY"), "old-value");
    assert.equal(store.resolveSecret("NEW_KEY"), "new-value");
  });
});

test("saving leaves only the vault file, private to the user", () => {
  withVault((file, dir) => {
    new SecretStore(file).setSecret("A_KEY", "value-a");
    assert.deepEqual(fs.readdirSync(dir), ["secrets.enc.json"]);
    if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
});

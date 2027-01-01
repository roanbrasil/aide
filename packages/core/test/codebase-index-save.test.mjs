import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodebaseIndex } from "../dist/index.js";

function makeTempProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-codebase-index-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, "sample.ts"),
    "export function lookupPolicy(id: string): string { return id; }\n",
    "utf8"
  );
  return dir;
}

function makeFsError(code, message = `${code}: mock fs error`) {
  const err = new Error(message);
  err.code = code;
  return err;
}

test("CodebaseIndex.save writes atomically via a unique temp file and renameSync", (t) => {
  const dir = makeTempProject(t);
  const indexDir = path.join(dir, ".aide", "index");
  const indexPath = path.join(indexDir, "index.json");
  const origRename = fs.renameSync;
  const seenRenames = [];

  t.mock.method(fs, "renameSync", (src, dest) => {
    seenRenames.push({ src: String(src), dest: String(dest) });
    return origRename.call(fs, src, dest);
  });

  const idx = new CodebaseIndex(dir);
  const res = idx.build();

  assert.equal(res.totalFiles, 1);
  assert.equal(res.totalSymbols, 1);
  assert.equal(seenRenames.length, 1);
  assert.equal(seenRenames[0].dest, indexPath);
  assert.notEqual(seenRenames[0].src, indexPath);
  assert.match(seenRenames[0].src, /\.tmp$/);
  assert.deepEqual(fs.readdirSync(indexDir), ["index.json"]);

  const saved = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  assert.equal(saved.version, 1);
  assert.ok(saved.files["sample.ts"]);
});

test("CodebaseIndex.save retries renameSync on transient EBUSY and EPERM", (t) => {
  const dir = makeTempProject(t);
  const indexDir = path.join(dir, ".aide", "index");
  const indexPath = path.join(indexDir, "index.json");
  const origRename = fs.renameSync;
  let attempts = 0;

  t.mock.method(fs, "renameSync", (src, dest) => {
    attempts++;
    if (attempts === 1) throw makeFsError("EBUSY");
    if (attempts === 2) throw makeFsError("EPERM");
    return origRename.call(fs, src, dest);
  });

  const idx = new CodebaseIndex(dir);
  const res = idx.build();

  assert.equal(attempts, 3);
  assert.equal(res.totalFiles, 1);
  assert.deepEqual(fs.readdirSync(indexDir), ["index.json"]);
  const saved = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  assert.ok(saved.files["sample.ts"]);
});

test("CodebaseIndex.save falls back to direct write and cleans up temp file when renameSync keeps throwing EBUSY", (t) => {
  const dir = makeTempProject(t);
  const indexDir = path.join(dir, ".aide", "index");
  const indexPath = path.join(indexDir, "index.json");
  let renameAttempts = 0;

  t.mock.method(fs, "renameSync", () => {
    renameAttempts++;
    throw makeFsError("EBUSY");
  });

  const idx = new CodebaseIndex(dir);
  const res = idx.build();

  assert.ok(renameAttempts > 1, "should retry renameSync before falling back");
  assert.equal(res.totalFiles, 1);
  assert.deepEqual(fs.readdirSync(indexDir), ["index.json"]);
  const saved = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  assert.ok(saved.files["sample.ts"]);
});

test("CodebaseIndex.save degrades cleanly if both renameSync and fallback write hit EBUSY", (t) => {
  const dir = makeTempProject(t);
  const indexDir = path.join(dir, ".aide", "index");
  const indexPath = path.join(indexDir, "index.json");
  const origWrite = fs.writeFileSync;

  t.mock.method(fs, "renameSync", () => {
    throw makeFsError("EBUSY");
  });
  t.mock.method(fs, "writeFileSync", (file, data, options) => {
    if (String(file) === indexPath) {
      throw makeFsError("EBUSY");
    }
    return origWrite.call(fs, file, data, options);
  });

  const idx = new CodebaseIndex(dir);
  const res = idx.build();

  assert.equal(res.totalFiles, 1);
  assert.deepEqual(fs.readdirSync(indexDir), []);
});

test("CodebaseIndex.save does not retry non-retryable errors and cleans up temp file", (t) => {
  const dir = makeTempProject(t);
  const indexDir = path.join(dir, ".aide", "index");
  let renameAttempts = 0;

  t.mock.method(fs, "renameSync", () => {
    renameAttempts++;
    throw makeFsError("ENOSPC");
  });

  const idx = new CodebaseIndex(dir);
  assert.throws(() => idx.build(), { code: "ENOSPC" });
  assert.equal(renameAttempts, 1);
  assert.deepEqual(fs.readdirSync(indexDir), []);
});

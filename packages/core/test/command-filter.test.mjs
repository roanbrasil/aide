import test from "node:test";
import assert from "node:assert/strict";
import { evaluateSandboxCommand, runSandboxedCommand } from "../dist/index.js";

test("an allowed name does not allow a program with that name at another path", () => {
  const policy = { allowedBinaries: ["node"] };
  assert.equal(evaluateSandboxCommand(["node", "--version"], policy).allowed, true);
  assert.equal(evaluateSandboxCommand(["./node", "--version"], policy).allowed, false);
  assert.equal(evaluateSandboxCommand(["/tmp/project/node", "--version"], policy).allowed, false);
  assert.equal(evaluateSandboxCommand(["..\\node", "--version"], policy).allowed, false);
});

test("an exact path can be allowed, but denied programs stay denied", () => {
  assert.equal(evaluateSandboxCommand([process.execPath, "--version"], { allowedBinaries: [process.execPath] }).allowed, true);
  assert.equal(evaluateSandboxCommand(["/bin/sh", "-c", "id"], { allowedBinaries: ["/bin/sh"] }).allowed, false);
});

test("results say that commands are not isolated", () => {
  assert.equal(runSandboxedCommand(process.cwd(), ["node", "--version"], { allowedBinaries: ["node"] }).isolation, "none");
  assert.equal(runSandboxedCommand(process.cwd(), ["rm"], { allowedBinaries: ["node"] }).isolation, "none");
});

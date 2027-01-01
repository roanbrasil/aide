import test from "node:test";
import assert from "node:assert/strict";
import {
  computeStateDiff,
  evaluateWatchExpressions,
  buildForkedInput,
} from "../dist/index.js";

test("computeStateDiff classifies added, removed, changed, and unchanged keys", () => {
  const before = {
    claim: { id: "CLM-1", amount: 1200 },
    status: "pending",
    legacyFlag: true,
    user: { tier: "silver", id: "u-1" },
  };
  const after = {
    claim: { id: "CLM-1", amount: 2500 },
    status: "pending",
    user: { id: "u-1", tier: "silver" }, // same content, different key order
    approver: "adjuster-1",
  };

  const diff = computeStateDiff(before, after);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.added, { approver: "adjuster-1" });
  assert.deepEqual(diff.removed, { legacyFlag: true });
  assert.deepEqual(diff.changed, {
    claim: {
      before: { id: "CLM-1", amount: 1200 },
      after: { id: "CLM-1", amount: 2500 },
    },
  });
  assert.deepEqual(diff.unchanged, ["status", "user"]);
});

test("computeStateDiff handles identical states, NaN, Date, arrays, and non-object inputs", () => {
  const t = new Date("2026-01-01T00:00:00.000Z");
  const same = computeStateDiff(
    { score: Number.NaN, createdAt: new Date(t.getTime()), tags: ["a", "b"] },
    { score: Number.NaN, createdAt: new Date(t.getTime()), tags: ["a", "b"] }
  );
  assert.equal(same.hasChanges, false);
  assert.deepEqual(same.added, {});
  assert.deepEqual(same.removed, {});
  assert.deepEqual(same.changed, {});
  assert.deepEqual(same.unchanged, ["createdAt", "score", "tags"]);

  const arrayDiff = computeStateDiff({ items: [1, 2] }, { items: [1, 3] });
  assert.equal(arrayDiff.hasChanges, true);
  assert.deepEqual(arrayDiff.changed.items, { before: [1, 2], after: [1, 3] });

  const fromNull = computeStateDiff(null, { a: 1 });
  assert.equal(fromNull.hasChanges, true);
  assert.deepEqual(fromNull.added, { a: 1 });

  const toUndefined = computeStateDiff({ a: 1 }, undefined);
  assert.equal(toUndefined.hasChanges, true);
  assert.deepEqual(toUndefined.removed, { a: 1 });

  const bothNonObjects = computeStateDiff("raw", [1, 2, 3]);
  assert.equal(bothNonObjects.hasChanges, false);
});

test("evaluateWatchExpressions resolves nested dot-paths, arrays, and falsy values safely", () => {
  const state = {
    claim: {
      amount: 1500,
      approved: false,
      deductible: 0,
      note: "",
      reviewer: null,
      items: [
        { sku: " windshield ", cost: 800 },
        { sku: "bumper", cost: 700 },
      ],
    },
    user: {
      tier: "gold",
    },
  };

  const results = evaluateWatchExpressions(state, [
    "claim.amount",
    "user.tier",
    "claim.approved",
    "claim.deductible",
    "claim.note",
    "claim.reviewer",
    "claim.items.0.cost",
    "claim.items[1].sku",
    "claim.items.5.sku",
    "claim.missing.deep",
  ]);

  assert.deepEqual(results, [
    { expression: "claim.amount", found: true, value: 1500 },
    { expression: "user.tier", found: true, value: "gold" },
    { expression: "claim.approved", found: true, value: false },
    { expression: "claim.deductible", found: true, value: 0 },
    { expression: "claim.note", found: true, value: "" },
    { expression: "claim.reviewer", found: true, value: null },
    { expression: "claim.items.0.cost", found: true, value: 800 },
    { expression: "claim.items[1].sku", found: true, value: "bumper" },
    { expression: "claim.items.5.sku", found: false, value: undefined },
    { expression: "claim.missing.deep", found: false, value: undefined },
  ]);
});

test("evaluateWatchExpressions blocks prototype access and invalid/unsafe syntax without eval", () => {
  const state = { claim: { amount: 500 } };
  const results = evaluateWatchExpressions(state, [
    "",
    "   ",
    "__proto__.polluted",
    "claim.constructor.prototype",
    "claim.toString",
    "claim.amount + 1",
    "process.exit(1)",
    ".claim.amount",
    "claim..amount",
  ]);

  assert.equal(results[0].found, false);
  assert.match(results[0].error ?? "", /Empty/);
  assert.equal(results[1].found, false);
  assert.match(results[1].error ?? "", /Empty/);
  assert.equal(results[2].found, false);
  assert.match(results[2].error ?? "", /Blocked unsafe path segment/);
  assert.equal(results[3].found, false);
  assert.match(results[3].error ?? "", /Blocked unsafe path segment/);
  // Inherited Object.prototype.toString is not an own property
  assert.equal(results[4].found, false);
  assert.equal(results[4].error, undefined);
  assert.equal(results[5].found, false);
  assert.match(results[5].error ?? "", /Invalid watch expression syntax/);
  assert.equal(results[6].found, false);
  assert.match(results[6].error ?? "", /Invalid watch expression syntax/);
  assert.equal(results[7].found, false);
  assert.match(results[7].error ?? "", /Invalid watch expression syntax/);
  assert.equal(results[8].found, false);
  assert.match(results[8].error ?? "", /Invalid watch expression syntax/);

  // Non-object state safely returns found: false
  const nonObj = evaluateWatchExpressions(null, ["claim.amount"]);
  assert.deepEqual(nonObj, [{ expression: "claim.amount", found: false, value: undefined }]);
});

test("buildForkedInput clones step state, applies nested and dot-path overrides, and computes diff", () => {
  const traceSteps = [
    {
      stepIndex: 0,
      nodeId: "intake",
      input: { claim: { id: "CLM-1", amount: 1200 }, user: { tier: "silver" } },
      output: { claim: { id: "CLM-1", amount: 1200 }, user: { tier: "silver" }, risk: "low" },
    },
    {
      stepIndex: 1,
      nodeId: "decide",
      input: { claim: { id: "CLM-1", amount: 1200 }, user: { tier: "silver" }, risk: "low" },
      output: { decision: "auto_approve" },
    },
  ];

  const forked = buildForkedInput(traceSteps, 1, {
    "claim.amount": 9500,
    user: { tier: "platinum", region: "us-east" },
    manualReview: true,
  });

  assert.equal(forked.stepIndex, 1);
  assert.equal(forked.nodeId, "decide");
  assert.deepEqual(forked.overriddenKeys, ["claim.amount", "manualReview", "user"]);
  assert.deepEqual(forked.input, {
    claim: { id: "CLM-1", amount: 9500 },
    user: { tier: "platinum", region: "us-east" },
    risk: "low",
    manualReview: true,
  });

  // Original trace and baseState must remain completely untouched
  assert.equal(traceSteps[1].input.claim.amount, 1200);
  assert.equal(traceSteps[1].input.user.tier, "silver");
  assert.equal(forked.baseState.claim.amount, 1200);

  // Diff reflects the exact overrides applied
  assert.equal(forked.diff.hasChanges, true);
  assert.deepEqual(forked.diff.added, { manualReview: true });
  assert.deepEqual(forked.diff.changed.claim, {
    before: { id: "CLM-1", amount: 1200 },
    after: { id: "CLM-1", amount: 9500 },
  });
  assert.deepEqual(forked.diff.unchanged, ["risk"]);

  // Watch expressions work seamlessly on the forked input
  const watches = evaluateWatchExpressions(forked.input, ["claim.amount", "user.tier", "manualReview"]);
  assert.deepEqual(
    watches.map((w) => w.value),
    [9500, "platinum", true]
  );
});

test("buildForkedInput falls back to previous output or step state and validates bounds & safety", () => {
  const steps = [
    { nodeId: "step0", output: { stage: 0, count: 1 } },
    { nodeId: "step1" }, // no input -> falls back to step0.output
    { nodeId: "step2", state: { stage: 2 } }, // previous has no output -> falls back to step2.state
  ];

  const fork1 = buildForkedInput(steps, 1, { count: 2 });
  assert.deepEqual(fork1.input, { stage: 0, count: 2 });

  const fork2 = buildForkedInput(steps, 2);
  assert.deepEqual(fork2.input, { stage: 2 });
  assert.equal(fork2.diff.hasChanges, false);

  assert.throws(() => buildForkedInput([], 0), RangeError);
  assert.throws(() => buildForkedInput(steps, -1), RangeError);
  assert.throws(() => buildForkedInput(steps, 3), RangeError);
  assert.throws(() => buildForkedInput(steps, 1.5), RangeError);

  assert.throws(
    () => buildForkedInput(steps, 1, { "nested.__proto__.polluted": true }),
    /Blocked unsafe override/
  );
  assert.throws(
    () => buildForkedInput(steps, 1, { constructor: { polluted: true } }),
    /Blocked unsafe override/
  );
  assert.equal(({}).polluted, undefined);
});

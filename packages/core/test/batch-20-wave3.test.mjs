import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import {
  compactConversation,
  classifyIntent,
  extractEntities,
  detectTextLanguage,
  lintPromptTemplate,
  scanDiffForSecrets,
  detectSqlInjectionPatterns,
  checkRequirementsPinning,
  lintDockerfile,
  auditHttpSecurityHeaders,
  parseCsvRecords,
  profileColumns,
  stratifiedSplit,
  buildClassificationReport,
  validateRowsAgainstContract,
  computeGitHotspots,
  computeContributorStats,
  listStaleBranches,
  lintConventionalCommit,
  recommendSemverBump,
  recommendSemverFromGit,
} from "../dist/index.js";

const REPO_ROOT = path.resolve(process.cwd(), "../..");

test("61. Conversation Compactor keeps system + recent turns and summarizes older turns", () => {
  const messages = [
    { role: "system", content: "You are the FastAPI QA engineer." },
    { role: "user", content: "We need FastAPI endpoints for tasks with Pydantic validation." },
    { role: "assistant", content: "FastAPI endpoints will validate tasks using Pydantic models and return 422 on errors." },
    { role: "user", content: "Also add a stats endpoint aggregating tasks by status." },
    { role: "assistant", content: "Stats endpoint added." },
    { role: "user", content: "Run the tests." },
    { role: "assistant", content: "All 5 tests pass." },
  ];
  const res = compactConversation(messages, { keepLast: 2, summarySentences: 2 });
  assert.equal(res.droppedCount, 4);
  assert.equal(res.keptMessages[0].role, "system");
  assert.ok(res.keptMessages[1].content.startsWith("Summary of 4 earlier"));
  assert.equal(res.keptMessages.at(-1).content, "All 5 tests pass.");
});

test("62. Intent Classifier picks the best-matching intent or falls back to unknown", () => {
  const intents = [
    { id: "billing", keywords: ["invoice", "refund", "charge"] },
    { id: "claims", keywords: ["claim", "policy", "deductible"] },
  ];
  assert.equal(classifyIntent("Where is my refund for this invoice?", intents).intent, "billing");
  assert.equal(classifyIntent("What is the deductible on my policy claim?", intents).intent, "claims");
  assert.equal(classifyIntent("hello there", intents).intent, "unknown");
});

test("63. Entity Extractor pulls emails, URLs, ISO dates, money amounts, and ticket IDs", () => {
  const e = extractEntities("Email ops@daath.ai about FDE-42 on 2026-12-15, refund $1,250.50 and R$ 300 — see https://roanbrasil.dev/aide/");
  assert.deepEqual(e.emails, ["ops@daath.ai"]);
  assert.deepEqual(e.ticketIds, ["FDE-42"]);
  assert.deepEqual(e.isoDates, ["2026-12-15"]);
  assert.deepEqual(e.moneyAmounts, [1250.5, 300]);
  assert.equal(e.urls[0], "https://roanbrasil.dev/aide/");
});

test("64. Language Detector distinguishes English, Portuguese, and Spanish", () => {
  assert.equal(detectTextLanguage("Please check the status of this claim and what you need").language, "en");
  assert.equal(detectTextLanguage("Você pode verificar isso para mim? Obrigado, não está funcionando").language, "pt");
  assert.equal(detectTextLanguage("Gracias por su ayuda, usted está muy amable con los clientes").language, "es");
});

test("65. Prompt Template Linter catches missing/unused vars, unbalanced braces, and embedded keys", () => {
  const ok = lintPromptTemplate("Classify {{claim}} for {{customer}}", { providedVariables: ["claim", "customer"] });
  assert.equal(ok.passed, true);
  const bad = lintPromptTemplate("Use key sk-abcdefghijklmnop1234 for {{claim} and {{customer}}", { providedVariables: ["claim", "extra"] });
  assert.equal(bad.passed, false);
  const rules = bad.findings.map((f) => f.rule);
  assert.ok(rules.includes("embedded_secret"));
  assert.ok(rules.includes("unbalanced_braces"));
  assert.ok(rules.includes("unused_variable"));
});

test("66. Diff Secret Scanner flags only secrets on added lines", () => {
  const diff = [
    "--- a/app.py",
    "+++ b/app.py",
    "-OLD = 'ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaa'",
    "+TOKEN = 'ghp_bbbbbbbbbbbbbbbbbbbbbbbbbbbb'",
    "+print('hello')",
  ].join("\n");
  const findings = scanDiffForSecrets(diff);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "github_token");
  assert.equal(findings[0].line, 4);
});

test("67. SQL Injection Detector flags f-string and template-literal SQL, not parameterized queries", () => {
  const src = [
    'cur.execute(f"SELECT * FROM users WHERE id = {user_id}")',
    'cur.execute("SELECT * FROM users WHERE id = %s", (user_id,))',
    "await db.query(`DELETE FROM tasks WHERE id = ${id}`)",
  ].join("\n");
  const findings = detectSqlInjectionPatterns(src);
  assert.deepEqual(findings.map((f) => f.line), [1, 3]);
});

test("68. Requirements Pin Checker reports unpinned Python dependencies", () => {
  const rep = checkRequirementsPinning("fastapi==0.136.0\nuvicorn>=0.30\nhttpx\n# comment\n-r base.txt\n");
  assert.equal(rep.total, 3);
  assert.equal(rep.pinned, 1);
  assert.deepEqual(rep.unpinned, ["uvicorn", "httpx"]);
});

test("69. Dockerfile Linter flags :latest, ADD url, curl|sh, ENV secrets, root user, and missing HEALTHCHECK", () => {
  const bad = lintDockerfile([
    "FROM python:latest",
    "ADD https://example.com/tool.tar.gz /opt/",
    "RUN curl -fsSL https://get.example.sh | sh",
    "ENV API_TOKEN=abc123",
  ].join("\n"));
  assert.equal(bad.passed, false);
  const rules = bad.findings.map((f) => f.rule);
  for (const r of ["unpinned_base_image", "add_remote_url", "curl_pipe_shell", "secret_in_env", "runs_as_root", "missing_healthcheck"]) {
    assert.ok(rules.includes(r), `expected rule ${r}`);
  }
  const good = lintDockerfile("FROM python:3.11-slim\nUSER app\nHEALTHCHECK CMD curl -f http://127.0.0.1:8080/health\n");
  assert.equal(good.passed, true);
  assert.equal(good.findings.length, 0);
});

test("70. HTTP Security Header Auditor scores a live local server's headers", async () => {
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/plain",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Access-Control-Allow-Origin": "*",
      Server: "nginx/1.25.3",
    });
    res.end("ok");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const { port } = srv.address();
    const rep = await auditHttpSecurityHeaders(`http://127.0.0.1:${port}/`);
    assert.equal(rep.status, 200);
    assert.deepEqual(rep.present.sort(), ["x-content-type-options", "x-frame-options"]);
    assert.ok(rep.missing.includes("content-security-policy"));
    assert.equal(rep.scorePct, 50);
    assert.equal(rep.warnings.length, 2);
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test("71. RFC 4180 CSV Parser handles quotes, escaped quotes, and embedded newlines", () => {
  const rows = parseCsvRecords('id,title,note\n1,"Hello, world","He said ""hi"""\n2,"Multi\nline",plain\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "Hello, world");
  assert.equal(rows[0].note, 'He said "hi"');
  assert.equal(rows[1].title, "Multi\nline");
});

test("72. Column Profiler infers types and computes stats", () => {
  const profiles = profileColumns([
    { amount: "100", approved: "true", status: "open" },
    { amount: "300", approved: "false", status: "open" },
    { amount: "", approved: "true", status: "closed" },
  ]);
  const amount = profiles.find((p) => p.column === "amount");
  assert.equal(amount.inferredType, "number");
  assert.equal(amount.nullCount, 1);
  assert.equal(amount.mean, 200);
  assert.equal(profiles.find((p) => p.column === "approved").inferredType, "boolean");
  assert.equal(profiles.find((p) => p.column === "status").topValues[0].value, "open");
});

test("73. Stratified Splitter preserves class ratios and is seed-reproducible", () => {
  const rows = [
    ...Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, label: "A" })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, label: "B" })),
  ];
  const s1 = stratifiedSplit(rows, "label", 0.2, 7);
  const s2 = stratifiedSplit(rows, "label", 0.2, 7);
  assert.deepEqual(s1.test.map((r) => r.id), s2.test.map((r) => r.id));
  assert.equal(s1.test.filter((r) => r.label === "A").length, 2);
  assert.equal(s1.test.filter((r) => r.label === "B").length, 1);
  assert.equal(s1.train.length + s1.test.length, 15);
});

test("74. Classification Report computes confusion matrix, per-class P/R/F1, accuracy, macro-F1", () => {
  const rep = buildClassificationReport(["cat", "cat", "dog", "dog"], ["cat", "dog", "dog", "dog"]);
  assert.deepEqual(rep.labels, ["cat", "dog"]);
  assert.deepEqual(rep.matrix, [[1, 1], [0, 2]]);
  assert.equal(rep.accuracy, 0.75);
  assert.equal(rep.perClass.cat.precision, 1);
  assert.equal(rep.perClass.cat.recall, 0.5);
  assert.equal(rep.perClass.dog.recall, 1);
});

test("75. Row Data Contract Validator checks required, type, enum, and range", () => {
  const res = validateRowsAgainstContract(
    [
      { id: "1", amount: "500", status: "open" },
      { id: "", amount: "-5", status: "weird" },
      { id: "3", amount: "abc", status: "closed" },
    ],
    [
      { name: "id", type: "string", required: true },
      { name: "amount", type: "number", min: 0 },
      { name: "status", type: "string", enum: ["open", "closed"] },
    ]
  );
  assert.equal(res.valid, false);
  assert.equal(res.violations.length, 4);
  assert.deepEqual([...new Set(res.violations.map((v) => v.row))], [2, 3]);
});

test("76. Git Hotspots reads real numstat churn from this repository", () => {
  const hot = computeGitHotspots(REPO_ROOT, { maxCommits: 50, top: 5 });
  assert.ok(hot.length >= 1);
  assert.ok(hot[0].commits >= 1);
  assert.ok(typeof hot[0].file === "string" && hot[0].file.length > 0);
});

test("77. Git Contributor Stats aggregates real commit authors", () => {
  const stats = computeContributorStats(REPO_ROOT, 100);
  assert.ok(stats.length >= 1);
  assert.ok(stats[0].commits >= 1);
});

test("78. Stale Branch Detector lists real local branches with age", (t) => {
  const repo = mkdtempSync(path.join(tmpdir(), "aide-branches-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: repo });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "fixture");
  git("branch", "feature");
  const branches = listStaleBranches(repo, 30);
  assert.ok(branches.some(b => b.branch === "feature"));
  assert.ok(branches.length >= 1);
  for (const b of branches) {
    assert.ok(b.branch.length > 0);
    assert.ok(Number.isFinite(b.ageDays));
  }
});

test("79. Conventional Commit Linter validates headers and detects breaking changes", () => {
  const ok = lintConventionalCommit("feat(core): add git insights");
  assert.equal(ok.valid, true);
  assert.equal(ok.type, "feat");
  assert.equal(ok.scope, "core");
  assert.equal(lintConventionalCommit("refactor(api)!: drop v1 routes").breaking, true);
  assert.equal(lintConventionalCommit("fixed some stuff").valid, false);
  assert.equal(lintConventionalCommit("feat: add thing.").valid, false);
});

test("80. Semver Recommender suggests major/minor/patch (advisory only) and reads real git history", () => {
  assert.equal(recommendSemverBump("0.8.0", ["fix: a", "docs: b"]).nextVersion, "0.8.1");
  assert.equal(recommendSemverBump("0.8.0", ["feat: a", "fix: b"]).nextVersion, "0.9.0");
  assert.equal(recommendSemverBump("1.4.2", ["feat!: breaking"]).nextVersion, "2.0.0");
  assert.equal(recommendSemverBump("0.8.0", ["chore: x"]).recommendedBump, "none");
  const fromGit = recommendSemverFromGit(REPO_ROOT, "0.8.0");
  assert.ok(["major", "minor", "patch", "none"].includes(fromGit.recommendedBump));
});

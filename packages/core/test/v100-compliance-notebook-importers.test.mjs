import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  scanProjectOwaspRulePacks,
  generateSignedEvidenceBundle,
  runCiComplianceGate,
  createResearchNotebook,
  queryResearchNotebook,
  generateCloudflareWorkerTarget,
  importExternalAgentFramework,
  ingestOtlpTracesToEvals,
  loadStudioUserState,
  saveStudioUserState,
} from "../dist/index.js";

test("v1.0.0 (#53/#54/#56): OWASP LLM/Agentic Top 10 Rule Packs, Signed AI-BOM Evidence Bundle & CI Compliance Gate", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-owasp-bom-"));
  try {
    fs.writeFileSync(path.join(tmp, "bad_agent.py"), 'secret = "sk-1234567890abcdefghijklmnop"\nresult = eval(user_input)\n', "utf8");
    const badScan = scanProjectOwaspRulePacks(tmp);
    assert.equal(badScan.passed, false);
    assert.ok(badScan.criticalCount >= 2);
    assert.ok(badScan.findings.some((f) => f.ruleId === "LLM02"));
    assert.ok(badScan.findings.some((f) => f.ruleId === "LLM05"));

    // Clean project passes OWASP scan & CI Compliance Gate
    fs.writeFileSync(path.join(tmp, "bad_agent.py"), 'def safe_handler(x):\n    return {"ok": True}\n', "utf8");
    const goodScan = scanProjectOwaspRulePacks(tmp);
    assert.equal(goodScan.passed, true);

    const bundle = generateSignedEvidenceBundle(tmp, { signingSecret: "audit-key-2026" });
    assert.equal(bundle.bomFormat, "CycloneDX-AIDE-AI-BOM");
    assert.ok(bundle.signature && bundle.signature.length === 64);
    assert.equal(bundle.owaspSummary.passed, true);

    const gate = runCiComplianceGate(tmp);
    assert.equal(gate.passed, true);
    assert.equal(gate.exitCode, 0);
    assert.match(gate.stepSummaryMarkdown, /PASSED/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("v1.0.0 (#49/#45/#30/#27/#40): Research Notebook (NotebookLM), Cloudflare Worker, LangGraph/CrewAI Importer, OTLP->Evals & Studio State", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-nb-imp-"));
  try {
    // 1. Source-Grounded Research Notebook (#49)
    fs.writeFileSync(path.join(tmp, "paper.md"), "# Speculative Decoding\nSpeculative decoding accelerates LLM inference by 2.5x using a small draft model.\n", "utf8");
    const nb = createResearchNotebook(tmp, { id: "ml-notes", title: "Inference Papers", sourceFiles: ["paper.md"] });
    assert.equal(nb.sources.length, 1);
    const ans = queryResearchNotebook(tmp, "ml-notes", "How much does speculative decoding accelerate inference?");
    assert.equal(ans.hits.length, 1);
    assert.match(ans.hits[0].citation, /\[paper\.md:1-/);
    assert.match(ans.studyBriefMarkdown, /Study Brief — Inference Papers/);

    // 2. Cloudflare Workers Target (#45)
    const cf = generateCloudflareWorkerTarget(tmp, { workerName: "claims-edge" });
    assert.deepEqual(cf.files, ["wrangler.toml", "src/worker.ts"]);
    assert.match(fs.readFileSync(path.join(cf.outDir, "src", "worker.ts"), "utf8"), /\/mcp/);

    // 3. LangGraph & CrewAI Importer (#30)
    const lg = importExternalAgentFramework(
      'g = StateGraph(State)\ng.add_node("triage", triage_fn)\ng.add_node("decide", decide_fn)\ng.add_edge("triage", "decide")\n'
    );
    assert.equal(lg.framework, "langgraph");
    assert.equal(lg.nodes.length, 2);
    assert.equal(lg.edges.length, 1);
    assert.match(lg.generatedManifestYaml, /apiVersion: aide\/v1/);

    const crew = importExternalAgentFramework(
      'a1 = Agent(role="Researcher")\na2 = Agent(role="Writer")\nc = Crew(agents=[a1, a2])\n'
    );
    assert.equal(crew.framework, "crewai");
    assert.equal(crew.nodes.length, 2);

    // 4. OTLP Trace -> Regression Eval Cases (#27)
    const tr = ingestOtlpTracesToEvals(tmp, [
      { name: "lookup_policy", status: { code: "OK" }, durationMs: 120 },
      { name: "approve_claim", status: { code: "ERROR", message: "timeout" }, durationMs: 6500, attributes: { claimId: "C-9" } },
    ]);
    assert.equal(tr.failingSpans, 1);
    assert.equal(tr.casesGenerated, 1);
    assert.ok(fs.existsSync(tr.outputFile));

    // 5. Studio Ergonomics State Persistence (#40)
    const saved = saveStudioUserState(tmp, {
      recentProjects: ["/repo/a", "/repo/b"],
      layout: { sidebarWidth: 280, splitRatio: 0.6, activeWorkspace: "arena" },
    });
    assert.equal(saved.layout.sidebarWidth, 280);
    const loaded = loadStudioUserState(tmp);
    assert.deepEqual(loaded.recentProjects, ["/repo/a", "/repo/b"]);
    assert.equal(loaded.layout.activeWorkspace, "arena");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

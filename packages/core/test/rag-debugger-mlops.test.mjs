import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  loadAideProject,
  SUPPORTED_VECTOR_STORES,
  chunkText,
  ingestRagDocuments,
  queryRagCollection,
  listVectorCollections,
  startAgentDebugSession,
  listDebugSessions,
  registerModelVersion,
  promoteModelVersion,
  compareModelVersions,
  generateServingManifest,
  listRegisteredModels,
} from "../dist/index.js";

function cloneSampleProject() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-rag-dbg-mlops-"));
  const src = path.resolve(process.cwd(), "../../examples/insurance-claims-agent");
  fs.cpSync(src, tmp, { recursive: true });
  return tmp;
}

test("RAG & Vector Store chunks documents, persists local vector index, and ranks cosine hits", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-rag-test-"));
  try {
    assert.ok(SUPPORTED_VECTOR_STORES.length >= 5);
    const docsDir = path.join(dir, "docs");
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(
      path.join(docsDir, "claims-policy.md"),
      "Insurance claims over $5000 require human adjuster approval and policy verification.\n\nLegacy policy IDs start with LEGACY-POL.",
      "utf8"
    );
    fs.writeFileSync(
      path.join(docsDir, "recipes.md"),
      "How to bake sourdough bread with flour, water, salt, and natural starter fermentation.",
      "utf8"
    );

    assert.ok(chunkText("a".repeat(250), { chunkSize: 100, overlap: 20 }).length >= 3);

    // Point to unreachable port so CI deterministically exercises local-tfidf fallback
    const ingest = await ingestRagDocuments(dir, "knowledge", "docs", {
      ollamaBaseUrl: "http://127.0.0.1:19999",
      allowFallback: true,
    });
    assert.equal(ingest.filesProcessed, 2);
    assert.ok(ingest.chunksIndexed >= 2);
    assert.equal(listVectorCollections(dir).length, 1);

    const hits = await queryRagCollection(dir, "knowledge", "legacy policy verification claims approval", {
      topK: 2,
      ollamaBaseUrl: "http://127.0.0.1:19999",
    });
    assert.equal(hits.length, 2);
    assert.ok(hits[0].sourcePath.includes("claims-policy.md"));
    assert.ok(hits[0].score > hits[1].score);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Agent Breakpoints & Step-Through Debugger records frames, state diffs, and conditional breakpoints", async () => {
  const dir = cloneSampleProject();
  try {
    const project = loadAideProject(dir);
    const firstNode = project.graphs[0]?.nodes[0]?.id ?? "triage";
    const trace = await startAgentDebugSession(project, {
      agentId: project.manifest.agents[0].id,
      input: { claim_id: "CLM-1", policy_id: "LEGACY-POL-1001", amount: 1200 },
      breakpoints: [{ nodeId: firstNode, condition: "status == 'ok'", enabled: true }],
    });
    assert.equal(trace.status, "completed");
    assert.ok(trace.frames.length >= 1);
    assert.ok(trace.hitBreakpoints.length >= 1);
    assert.equal(trace.frames[trace.hitBreakpoints[0]].hitBreakpoint, true);

    const sessions = listDebugSessions(dir);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].sessionId, trace.sessionId);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Model Registry registers versions with SHA-256, promotes with archive rotation, compares metrics & emits serving config", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-mlops-test-"));
  try {
    const artifact = path.join(dir, "model-v1.bin");
    fs.writeFileSync(artifact, "binary-weights-v1", "utf8");

    const v1 = registerModelVersion(dir, {
      name: "claims-classifier",
      version: "1.0.0",
      framework: "onnx",
      artifactPath: "model-v1.bin",
      metrics: { f1: 0.88, latency_ms: 42 },
    });
    assert.match(v1.sha256, /^[a-f0-9]{64}$/);
    assert.equal(v1.stage, "dev");

    const v2 = registerModelVersion(dir, {
      name: "claims-classifier",
      version: "1.1.0",
      framework: "onnx",
      metrics: { f1: 0.93, latency_ms: 35 },
    });

    promoteModelVersion(dir, "claims-classifier", "1.0.0", "production", "alice@daath.ai");
    promoteModelVersion(dir, "claims-classifier", "1.1.0", "production", "bob@daath.ai");

    const all = listRegisteredModels(dir);
    assert.equal(all.find((m) => m.version === "1.0.0")?.stage, "archived");
    assert.equal(all.find((m) => m.version === "1.1.0")?.stage, "production");

    const cmp = compareModelVersions(dir, "claims-classifier", "1.0.0", "1.1.0");
    assert.equal(cmp.metricDeltas.f1.delta, 0.05);
    assert.equal(cmp.metricDeltas.latency_ms.delta, -7);

    const serve = generateServingManifest(v2);
    assert.equal(serve.format, "vllm-serve.yaml");
    assert.ok(serve.content.includes("claims-classifier"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

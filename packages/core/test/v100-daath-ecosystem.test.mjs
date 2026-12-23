import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  startAylluDiscussion,
  postAylluMessage,
  listAylluDiscussions,
  rememberAylluFact,
  recallAylluFacts,
  routeAylluWork,
  chaskiUpsertDocument,
  chaskiSemanticQuery,
  getChaskiStats,
  buildAnpAgentCard,
  createAnpEnvelope,
  verifyAnpEnvelope,
  scaffoldProjectFromIdea,
  scanProjectOwaspRulePacks,
} from "../dist/index.js";
import { productPlugins } from "../dist/plugins/products.js";

test("Daath AI Ecosystem (Ayllu + Chaski + AI-Native-Protocol + Idea-to-Project) works end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-daath-eco-"));
  try {
    // 1. Idea-to-Project full-stack scaffold
    const projDir = path.join(tmp, "legal-contract-ai");
    const scaffold = scaffoldProjectFromIdea({
      idea: "Legal contract analyzer with Ayllu multi-agent debate, Chaski semantic search and AI-Native-Protocol",
      targetDir: projDir,
      projectName: "legal-contract-ai",
    });
    assert.equal(scaffold.projectName, "legal-contract-ai");
    assert.equal(scaffold.anpDid, "did:aide:legal-contract-ai");
    assert.ok(scaffold.filesCreated.includes("aide.yaml"));
    assert.ok(scaffold.filesCreated.includes(".aide/anp/agent-card.json"));
    assert.ok(scaffold.filesCreated.includes(".aide/ayllu/charter.json"));
    assert.ok(scaffold.filesCreated.includes(".aide/chaski/schema.json"));

    // Generated project passes OWASP LLM/Agentic security scan cleanly
    assert.equal(scanProjectOwaspRulePacks(projDir).passed, true);

    // 2. Ayllu Multi-Agent Discussions, Routing & Memory
    const disc = startAylluDiscussion(projDir, {
      topic: "Choose clause extraction schema",
      openingMessage: "Should we use structured JSON schema for legal clauses?",
    });
    postAylluMessage(projDir, disc.id, {
      sender: "architect",
      role: "architect",
      content: "Yes, enforce strict JSON schema and store embeddings in Chaski.",
    });
    assert.equal(listAylluDiscussions(projDir).length, 1);
    assert.equal(listAylluDiscussions(projDir)[0].messages.length, 2);

    rememberAylluFact(projDir, { key: "embedding_model", value: "bge-m3 via local Ollama", tags: ["chaski", "rag"] });
    const recalled = recallAylluFacts(projDir, "bge-m3");
    assert.equal(recalled.length, 1);
    assert.equal(routeAylluWork("Design ANP protocol contract").recommendedRole, "architect");
    assert.equal(routeAylluWork("Quick format summary").driver, "aide-slm");

    // 3. Chaski Semantic Store & Query
    chaskiUpsertDocument(projDir, {
      collection: "knowledge",
      text: "Indemnification clauses require mutual liability caps and legal review.",
      metadata: { source: "playbook.md" },
    });
    const hits = chaskiSemanticQuery(projDir, { collection: "knowledge", query: "liability caps indemnification" });
    assert.equal(hits.length, 1);
    assert.ok(hits[0].score >= 0.9);
    const stats = await getChaskiStats(projDir, {});
    assert.equal(stats.mode, "local");
    assert.equal(stats.totalDocuments, 1);

    // 4. AI-Native-Protocol (ANP) DID Card & Signed Envelope
    const card = buildAnpAgentCard({ projectName: "legal-contract-ai" });
    assert.equal(card.did, "did:aide:legal-contract-ai");
    assert.ok(card.protocolsSupported.includes("anp/1.0"));
    assert.ok(card.protocolsSupported.includes("mcp/2026-07-28"));

    const secret = "anp-shared-secret";
    const env = createAnpEnvelope({
      fromDid: card.did,
      toDid: "did:aide:ayllu-coordinator",
      intent: "debate.propose",
      payload: { clause: "liability_cap" },
      signingSecret: secret,
    });
    assert.equal(verifyAnpEnvelope(env, secret).valid, true);
    assert.equal(verifyAnpEnvelope({ ...env, intent: "tampered" }, secret).valid, false);

    // 5. Product Plugins register Ayllu & ANP independently
    const plugins = productPlugins({
      AIDE_AYLLU_URL: "http://127.0.0.1:8091",
      AIDE_ANP_URL: "http://127.0.0.1:8092",
    });
    const ids = plugins.map((p) => p.id);
    assert.ok(ids.includes("@aide-ide/plugin-ayllu"));
    assert.ok(ids.includes("@aide-ide/plugin-anp"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

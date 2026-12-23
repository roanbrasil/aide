import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAideProject,
  startAgentProtocolServer,
  callA2aAgent,
  generateEmbeddableChatWidget,
  generateProtocolContractTests,
} from "../dist/index.js";

const EXAMPLE_PROJECT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../examples/insurance-claims-agent"
);

test("Protocols: sample agent answers over HTTP, A2A JSON-RPC, and AG-UI SSE with documented OpenAPI & Agent Card", async () => {
  const project = loadAideProject(EXAMPLE_PROJECT);
  const srv = await startAgentProtocolServer(project, { apiKey: "secret-key", rateLimitPerMinute: 20 });
  try {
    // 1. A2A Agent Card
    const cardRes = await fetch(srv.cardUrl);
    assert.equal(cardRes.status, 200);
    const card = await cardRes.json();
    assert.equal(card.protocolVersion, "0.2");
    assert.ok(card.skills.length >= 1);

    // 2. OpenAPI 3.1 schema
    const oapiRes = await fetch(srv.openApiUrl);
    assert.equal(oapiRes.status, 200);
    const oapi = await oapiRes.json();
    assert.equal(oapi.openapi, "3.1.0");
    assert.ok(oapi.paths["/v1/invoke"]);

    // 3. Auth enforced on /v1/invoke
    const unauth = await fetch(`${srv.url}/v1/invoke`, { method: "POST", body: JSON.stringify({ input: {} }) });
    assert.equal(unauth.status, 401);

    // 4. Authenticated REST invoke
    const okRes = await fetch(`${srv.url}/v1/invoke`, {
      method: "POST",
      headers: { Authorization: "Bearer secret-key", "Content-Type": "application/json" },
      body: JSON.stringify({ input: { claim_id: "CLM-1", policy_id: "POL-1", amount: 500 } }),
    });
    assert.equal(okRes.status, 200);
    const inv = await okRes.json();
    assert.equal(inv.status, "completed");

    // 5. A2A client tasks/send + tasks/get
    const a2a = await callA2aAgent(project, srv.url, { claim_id: "CLM-2", amount: 250 }, { apiKey: "secret-key", taskId: "t-1" });
    assert.equal(a2a.task.id, "t-1");
    assert.equal(a2a.task.status, "completed");

    // 6. AG-UI SSE stream
    const sseRes = await fetch(`${srv.url}/v1/ag-ui/stream`, {
      method: "POST",
      headers: { Authorization: "Bearer secret-key", "Content-Type": "application/json" },
      body: JSON.stringify({ input: { claim_id: "CLM-3" } }),
    });
    assert.equal(sseRes.status, 200);
    const sseBody = await sseRes.text();
    assert.match(sseBody, /RUN_STARTED/);
    assert.match(sseBody, /RUN_FINISHED/);

    // 7. Embeddable widget & contract test generation
    assert.match(generateEmbeddableChatWidget(srv.url, srv.agentId), /aide-widget-/);
    assert.equal(generateProtocolContractTests(srv.url, srv.agentId).length, 4);
  } finally {
    await srv.close();
  }
});

test("Protocols: rate limit returns HTTP 429 when exceeded", async () => {
  const project = loadAideProject(EXAMPLE_PROJECT);
  const srv = await startAgentProtocolServer(project, { rateLimitPerMinute: 1 });
  try {
    const r1 = await fetch(`${srv.url}/v1/invoke`, { method: "POST", body: JSON.stringify({ input: {} }) });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${srv.url}/v1/invoke`, { method: "POST", body: JSON.stringify({ input: {} }) });
    assert.equal(r2.status, 429);
  } finally {
    await srv.close();
  }
});

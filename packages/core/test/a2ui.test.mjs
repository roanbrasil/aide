import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_A2UI_CATALOG,
  validateA2uiMessages,
  serializeA2uiJsonl,
  parseA2uiJsonl,
  applyA2uiStream,
  renderA2uiSurfaceHtml,
  resolveJsonPointer,
  loadAideProject,
  startAgentProtocolServer,
} from "../dist/index.js";

const EXAMPLE_PROJECT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../examples/insurance-claims-agent"
);

test("A2UI v1.0 validates approved Component Catalog and blocks unsafe/unregistered widgets", () => {
  assert.ok(DEFAULT_A2UI_CATALOG.length >= 12);

  const valid = validateA2uiMessages([
    { version: "1.0", createSurface: { surfaceId: "s1", data: { claim: { id: "CLM-1" } } } },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "s1",
        components: [
          { id: "root", component: { Container: { children: ["t1"] } } },
          { id: "t1", component: { Text: { text: { "@path": "/claim/id" }, usageHint: "h1" } } },
        ],
      },
    },
  ]);
  assert.equal(valid.valid, true);

  const malicious = validateA2uiMessages([
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "s1",
        components: [{ id: "evil", component: { Script: { code: "alert(1)" } } }],
      },
    },
  ]);
  assert.equal(malicious.valid, false);
  assert.match(malicious.errors[0], /not in the approved A2UI Component Catalog/i);
});

test("A2UI v1.0 resolves RFC 6901 @path pointers and renders XSS-safe HTML", () => {
  assert.equal(resolveJsonPointer({ user: { name: "Ada" } }, "/user/name"), "Ada");

  const msgs = [
    { version: "1.0", createSurface: { surfaceId: "xss_test" } },
    { version: "1.0", updateDataModel: { surfaceId: "xss_test", data: { title: "<script>alert(1)</script>" } } },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "xss_test",
        components: [
          { id: "root", component: { Card: { title: { "@path": "/title" }, children: ["btn"] } } },
          { id: "btn", component: { Button: { label: "Approve", action: { name: "approve" } } } },
        ],
      },
    },
  ];
  const roundTrip = parseA2uiJsonl(serializeA2uiJsonl(msgs));
  const surfaces = applyA2uiStream(roundTrip);
  const html = renderA2uiSurfaceHtml(surfaces.get("xss_test"));
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /data-action="approve"/);
});

test("A2UI v1.0 streams live JSONL from Agent Protocol Server /v1/a2ui/stream", async () => {
  const project = loadAideProject(EXAMPLE_PROJECT);
  const srv = await startAgentProtocolServer(project);
  try {
    const res = await fetch(`${srv.url}/v1/a2ui/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: { claim_id: "CLM-A2UI", amount: 400 }, surfaceId: "claims_card" }),
    });
    assert.equal(res.status, 200);
    const jsonl = await res.text();
    const msgs = parseA2uiJsonl(jsonl);
    assert.equal(msgs.length, 3);
    assert.equal(validateA2uiMessages(msgs).valid, true);
    const surfaces = applyA2uiStream(msgs);
    const html = renderA2uiSurfaceHtml(surfaces.get("claims_card"));
    assert.match(html, /claims-agent/);
    assert.match(html, /completed/);
  } finally {
    await srv.close();
  }
});

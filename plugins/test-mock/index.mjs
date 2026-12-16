/**
 * Official AIDE Deterministic Test Mock Plugin (CI & offline dev only — blocked in production release gates).
 */
export function activate(registry) {
  registry.register({
    id: "aide-test-mock",
    name: "Deterministic Test Mock & Cassette Plugin (CI Only)",
    version: "0.8.0",
    assistantTools: {
      test_mock_reply: {
        id: "test_mock_reply",
        description: "Deterministic CI-only mock model reply (explicitly stamped isMock=true and productionBlocked=true)",
        execute: async (args) => ({
          content: `[MOCK] Deterministic response for: ${String(args?.prompt ?? "")}`,
          isMock: true,
          productionBlocked: true,
        }),
      },
    },
  });
}

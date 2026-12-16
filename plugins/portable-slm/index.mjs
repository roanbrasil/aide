/**
 * Official AIDE Portable SLM Plugin — connects to real CPU-friendly local models (e.g. qwen2.5-coder:0.5b).
 */
export function activate(registry) {
  registry.register({
    id: "aide-portable-slm",
    name: "Portable SLM (CPU-Friendly Local Models)",
    version: "0.8.0",
    assistantTools: {
      portable_slm_status: {
        id: "portable_slm_status",
        description: "Probe local Ollama for ultra-light CPU-friendly SLMs (qwen2.5-coder:0.5b, gemma3:1b, llama3.2:1b)",
        execute: async () => {
          const res = await fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(2500) }).catch(() => null);
          if (!res || !res.ok) {
            return { ready: false, tip: "Run: ollama serve && ollama pull qwen2.5-coder:0.5b" };
          }
          const data = await res.json();
          const models = (data.models ?? []).map((m) => m.name);
          return { ready: models.length > 0, models };
        },
      },
    },
  });
}

import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";
import { AnnotationQueue } from "../evals/datasets.js";

export interface PublishedFieldSpec {
  name: string;
  type: "string" | "number" | "boolean" | "enum";
  required: boolean;
  options?: string[];
}

export interface PublishAppOptions {
  agentId?: string;
  title?: string;
  mode?: "form" | "chat";
  apiBase?: string;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Extracts typed input form fields from the project's primary Data Contract JSON Schema (#129).
 */
export function extractFormFieldsFromProject(project: LoadedAideProject): PublishedFieldSpec[] {
  const schema = project.contracts[0]?.schema as
    | { properties?: Record<string, { type?: string; enum?: unknown[] }>; required?: string[] }
    | undefined;
  if (!schema?.properties) {
    return [{ name: "message", type: "string", required: true }];
  }
  const reqSet = new Set(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, prop]) => {
    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      return { name, type: "enum", required: reqSet.has(name), options: prop.enum.map(String) };
    }
    if (prop.type === "number" || prop.type === "integer") {
      return { name, type: "number", required: reqSet.has(name) };
    }
    if (prop.type === "boolean") {
      return { name, type: "boolean", required: reqSet.has(name) };
    }
    return { name, type: "string", required: reqSet.has(name) };
  });
}

/**
 * Generates a self-contained, zero-CDN HTML/JS interactive web app (form or chat)
 * branded from the AIDE project, with feedback buttons wired to AnnotationQueue (#129).
 */
export function generatePublishedAppHtml(
  project: LoadedAideProject,
  options: PublishAppOptions = {}
): { html: string; fields: PublishedFieldSpec[]; agentId: string; mode: "form" | "chat" } {
  const agent = options.agentId
    ? project.manifest.agents.find((a) => a.id === options.agentId) ?? project.manifest.agents[0]
    : project.manifest.agents[0];
  const agentId = agent?.id ?? "default";
  const title = options.title ?? project.manifest.name;
  const desc = project.manifest.description ?? `Interactive AIDE app for ${agentId}`;
  const mode = options.mode ?? "form";
  const fields = extractFormFieldsFromProject(project);
  const apiBase = (options.apiBase ?? "").replace(/\/+$/, "");

  const fieldControls = fields
    .map((f) => {
      const req = f.required ? " required" : "";
      if (f.type === "enum" && f.options) {
        const opts = f.options
          .map((o) => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`)
          .join("");
        return `<label class="f"><span>${escapeHtml(f.name)}</span><select name="${escapeHtml(f.name)}"${req}>${opts}</select></label>`;
      }
      if (f.type === "boolean") {
        return `<label class="f row"><input type="checkbox" name="${escapeHtml(f.name)}" /><span>${escapeHtml(f.name)}</span></label>`;
      }
      const inputType = f.type === "number" ? "number" : "text";
      return `<label class="f"><span>${escapeHtml(f.name)}</span><input type="${inputType}" name="${escapeHtml(f.name)}" placeholder="${escapeHtml(f.name)}"${req} /></label>`;
    })
    .join("\n          ");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — AIDE App</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0e1116;color:#e6edf3;margin:0;padding:24px;}
    .wrap{max-width:760px;margin:0 auto;background:#161b22;border:1px solid #30363d;border-radius:12px;padding:24px;}
    h1{margin:0 0 6px;font-size:22px;} .dim{color:#8b949e;font-size:13px;margin-bottom:18px;}
    .f{display:flex;flex-direction:column;gap:6px;margin-bottom:12px;font-size:13px;}
    .f.row{flex-direction:row;align-items:center;}
    input,select,textarea{background:#0d1117;color:#e6edf3;border:1px solid #30363d;border-radius:6px;padding:8px 10px;font-size:14px;}
    button{background:#238636;color:#fff;border:0;border-radius:6px;padding:9px 14px;font-size:14px;cursor:pointer;}
    button.sec{background:#21262d;border:1px solid #30363d;}
    pre{background:#0d1117;border:1px solid #30363d;border-radius:8px;padding:12px;overflow:auto;font-size:13px;}
    .fb{display:flex;gap:8px;align-items:center;margin-top:10px;}
  </style>
</head>
<body>
  <div class="wrap">
    <h1>${escapeHtml(title)}</h1>
    <div class="dim">${escapeHtml(desc)} · Agent: <code>${escapeHtml(agentId)}</code> · Mode: ${mode}</div>
    <form id="app-form">
      ${mode === "chat" ? '<label class="f"><span>Message</span><textarea name="message" rows="3" required placeholder="Ask the agent..."></textarea></label>' : fieldControls}
      <button type="submit">Run ${escapeHtml(agentId)}</button>
    </form>
    <div id="out-wrap" style="margin-top:18px;display:none;">
      <pre id="out"></pre>
      <div class="fb">
        <span class="dim" style="margin:0;">Feedback (saved to AIDE Annotation Queue):</span>
        <button type="button" class="sec" id="fb-up">👍 Good</button>
        <button type="button" class="sec" id="fb-down">👎 Needs Fix</button>
        <span id="fb-status" class="dim" style="margin:0;"></span>
      </div>
    </div>
  </div>
  <script>
    let lastInput = null, lastOutput = null;
    const token = new URLSearchParams(location.hash.slice(1)).get("token") || sessionStorage.getItem("aide.token") || "";
    const headers = () => ({ "Content-Type": "application/json", ...(token ? { "X-Aide-Token": token } : {}) });
    document.getElementById("app-form").onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const input = {};
      for (const [k, v] of fd.entries()) input[k] = isNaN(Number(v)) || v === "" ? v : Number(v);
      lastInput = input;
      const res = await fetch("${apiBase}/api/publish/run", {
        method: "POST", headers: headers(), body: JSON.stringify({ agentId: "${escapeHtml(agentId)}", input })
      });
      const json = await res.json();
      lastOutput = json.state ?? json;
      document.getElementById("out").textContent = JSON.stringify(lastOutput, null, 2);
      document.getElementById("out-wrap").style.display = "block";
      document.getElementById("fb-status").textContent = "";
    };
    async function sendFeedback(rating) {
      const res = await fetch("${apiBase}/api/publish/feedback", {
        method: "POST", headers: headers(),
        body: JSON.stringify({ agentId: "${escapeHtml(agentId)}", input: lastInput, output: lastOutput, rating })
      });
      document.getElementById("fb-status").textContent = res.ok ? "Saved to Annotation Queue ✓" : "Failed";
    }
    document.getElementById("fb-up").onclick = () => sendFeedback("positive");
    document.getElementById("fb-down").onclick = () => sendFeedback("negative");
  </script>
</body>
</html>`;

  return { html, fields, agentId, mode };
}

/** Records end-user feedback from a published app directly into AIDE's AnnotationQueue (#129). */
export function recordPublishedAppFeedback(
  rootDir: string,
  feedback: { agentId: string; input: unknown; output: unknown; rating: "positive" | "negative"; note?: string }
) {
  const queue = new AnnotationQueue(rootDir);
  return queue.enqueueFeedback({
    agentId: feedback.agentId,
    input:
      feedback.input && typeof feedback.input === "object" && !Array.isArray(feedback.input)
        ? (feedback.input as Record<string, unknown>)
        : { value: feedback.input },
    actualOutput:
      feedback.output && typeof feedback.output === "object" && !Array.isArray(feedback.output)
        ? (feedback.output as Record<string, unknown>)
        : { value: feedback.output },
    rating: feedback.rating,
    notes: feedback.note ?? `Published app feedback (${feedback.rating})`,
  });
}

/** Exports the standalone web app bundle (index.html + manifest.json) into deploy/app/<agentId>. */
export function exportPublishedAppBundle(
  project: LoadedAideProject,
  options: PublishAppOptions & { outDir?: string } = {}
): { outDir: string; files: string[]; fields: PublishedFieldSpec[]; agentId: string } {
  const generated = generatePublishedAppHtml(project, options);
  const outDir = options.outDir
    ? path.resolve(project.rootDir, options.outDir)
    : path.join(project.rootDir, "deploy", "app", generated.agentId);
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, "index.html"), generated.html, "utf8");
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(
      {
        name: project.manifest.name,
        version: project.manifest.version,
        agentId: generated.agentId,
        mode: generated.mode,
        fields: generated.fields,
        generatedAt: new Date().toISOString(),
      },
      null,
      2
    ),
    "utf8"
  );

  return {
    outDir: path.relative(project.rootDir, outDir).replace(/\\/g, "/"),
    files: ["index.html", "manifest.json"],
    fields: generated.fields,
    agentId: generated.agentId,
  };
}

import { sanitizeSupportText } from "../support/diagnostics.js";

export interface ExportChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  ts?: string;
}

export type ChatExportFormat = "markdown" | "html" | "sft-jsonl";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Exports a conversation transcript to Markdown, XSS-safe HTML, or SFT JSONL
 * (ready for `aide finetune scaffold`), redacting secrets & PII automatically.
 */
export function exportConversationTranscript(
  messages: ExportChatMessage[],
  format: ChatExportFormat = "markdown",
  opts: { title?: string } = {}
): { format: ChatExportFormat; content: string; redactionsApplied: number } {
  let redactionsApplied = 0;
  const clean = messages.map((m) => {
    const s = sanitizeSupportText(m.content);
    redactionsApplied += s.redactions;
    return { ...m, content: s.text };
  });

  if (format === "sft-jsonl") {
    const lines: string[] = [];
    for (let i = 0; i < clean.length - 1; i++) {
      if (clean[i].role === "user" && clean[i + 1].role === "assistant") {
        lines.push(JSON.stringify({ instruction: clean[i].content, output: clean[i + 1].content }));
      }
    }
    return { format, content: lines.join("\n") + (lines.length ? "\n" : ""), redactionsApplied };
  }

  const title = opts.title ?? "AIDE Conversation Export";
  if (format === "html") {
    const body = clean
      .map(
        (m) =>
          `<div class="msg msg-${escapeHtml(m.role)}"><strong>${escapeHtml(m.role)}</strong><pre>${escapeHtml(m.content)}</pre></div>`
      )
      .join("\n");
    return {
      format,
      content: `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1>\n${body}\n</body></html>\n`,
      redactionsApplied,
    };
  }

  const md = [
    `# ${title}`,
    "",
    ...clean.flatMap((m) => [`### ${m.role.toUpperCase()}${m.ts ? ` (${m.ts})` : ""}`, "", m.content, ""]),
  ].join("\n");
  return { format, content: md, redactionsApplied };
}

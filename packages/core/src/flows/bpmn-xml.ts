/** Prefixes the BPMN readers in this folder expect, by namespace URI. */
const CANONICAL_PREFIX: Record<string, string> = {
  "http://www.omg.org/spec/BPMN/20100524/MODEL": "bpmn",
  "http://www.omg.org/spec/BPMN/20100524/DI": "bpmndi",
  "http://www.omg.org/spec/DD/20100524/DC": "dc",
  "http://www.omg.org/spec/DD/20100524/DI": "di",
};

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.-]*)(?::([A-Za-z_][\w.-]*))?((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * Rewrites equivalent BPMN XML into the one form the readers match: `bpmn:` element prefixes,
 * double-quoted attributes, no raw `>` in values and no comments. Other tools legitimately write
 * `bpmn2:`, a default namespace or single quotes. Running it twice gives the same result.
 */
export function normalizeBpmnXml(xml: string): string {
  const prefixes = new Map<string, string>();
  for (const match of xml.replace(/<!--[\s\S]*?-->/g, "").matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const canonical = CANONICAL_PREFIX[(match[2] ?? match[3]).trim()];
    if (canonical) prefixes.set(match[1] ?? "", canonical);
  }

  return xml.replace(TOKEN, (token, cdata: string | undefined, close: string, first: string, second: string | undefined, attrs: string, selfClose: string) => {
    if (token.startsWith("<!--")) return "";
    if (cdata !== undefined) return cdata.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    if (token.startsWith("<?")) return token;
    const prefix = second === undefined ? "" : first;
    const local = second ?? first;
    const canonical = prefixes.get(prefix) ?? prefix;
    const rewritten = attrs.replace(ATTRIBUTE, (_all, name: string, double?: string, single?: string) => {
      const value = (double ?? single ?? "").replace(/"/g, "&quot;").replace(/>/g, "&gt;");
      const declared = name === "xmlns" ? "" : name.startsWith("xmlns:") ? name.slice(6) : undefined;
      const renamed = declared === undefined ? undefined : prefixes.get(declared);
      return `${renamed ? `xmlns:${renamed}` : name}="${value}"`;
    });
    return `<${close}${canonical ? `${canonical}:` : ""}${local}${rewritten}${selfClose}>`;
  });
}

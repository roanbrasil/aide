import fs from "node:fs";
import path from "node:path";
import type { AgentConfig, AgentGraph, AgentGraphEdge, AgentGraphNode, AgentNodeKind } from "../types.js";

type Runtime = "python" | "typescript";

const VALID_KINDS = new Set<AgentNodeKind>([
  "model",
  "tool",
  "router",
  "memory",
  "human_in_loop",
  "loop",
  "parallel",
  "condition",
  "subagent",
  "harness",
  "planner",
  "supervisor",
  "retriever",
  "schema",
  "transform",
  "guardrail",
  "judge",
  "pii_redact",
]);

const MANAGED_NODE_KEYS = ["id", "kind", "label", "tool", "model", "description", "x", "y"] as const;
const MANAGED_NODE_KEY_SET = new Set<string>(MANAGED_NODE_KEYS);

interface ParsedAttr {
  key?: string;
  rawKey?: string;
  rawValue?: string;
  rawEntry?: string;
  shorthand?: boolean;
  stringValue?: string;
  numberValue?: number;
}

interface ParsedNodeStatement {
  kind: "node";
  line: number;
  closeLine: number;
  replaceStart: number;
  replaceEnd: number;
  attrs: ParsedAttr[];
  attrMap: Map<string, ParsedAttr>;
  error?: string;
}

interface ParsedEdgeStatement {
  kind: "edge";
  line: number;
  startLine: number;
  endLine: number;
  edge?: AgentGraphEdge;
  error?: string;
}

type ManagedStatement = ParsedNodeStatement | ParsedEdgeStatement;

function quote(value: string): string {
  return JSON.stringify(value);
}

function lineAtOffset(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

function isAtLineStart(source: string, offset: number): boolean {
  return offset === 0 || source[offset - 1] === "\n";
}

function isOnlyIndentBefore(source: string, offset: number): boolean {
  let i = offset - 1;
  while (i >= 0 && source[i] !== "\n") {
    if (source[i] !== " " && source[i] !== "\t") return false;
    i--;
  }
  return true;
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_$]/.test(ch);
}

interface SkipResult {
  next: number;
  isComment: boolean;
  unterminated?: boolean;
}

/**
 * If `source[index]` starts a string literal or comment for the given runtime,
 * returns the index right after it. Otherwise returns null.
 */
function skipStringOrComment(source: string, index: number, runtime: Runtime): SkipResult | null {
  const ch = source[index];
  if (runtime === "python") {
    if (ch === "#") {
      let i = index + 1;
      while (i < source.length && source[i] !== "\n") i++;
      return { next: i, isComment: true };
    }
    if (ch === '"' || ch === "'") {
      const triple = source[index + 1] === ch && source[index + 2] === ch;
      if (triple) {
        let i = index + 3;
        while (i < source.length) {
          if (source[i] === "\\") {
            i += 2;
            continue;
          }
          if (source[i] === ch && source[i + 1] === ch && source[i + 2] === ch) {
            return { next: i + 3, isComment: false };
          }
          i++;
        }
        return { next: source.length, isComment: false, unterminated: true };
      }
      let i = index + 1;
      while (i < source.length) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "\n") {
          return { next: i, isComment: false, unterminated: true };
        }
        if (source[i] === ch) {
          return { next: i + 1, isComment: false };
        }
        i++;
      }
      return { next: source.length, isComment: false, unterminated: true };
    }
    return null;
  }

  // TypeScript
  if (ch === "/" && source[index + 1] === "/") {
    let i = index + 2;
    while (i < source.length && source[i] !== "\n") i++;
    return { next: i, isComment: true };
  }
  if (ch === "/" && source[index + 1] === "*") {
    const end = source.indexOf("*/", index + 2);
    if (end === -1) return { next: source.length, isComment: true, unterminated: true };
    return { next: end + 2, isComment: true };
  }
  if (ch === '"' || ch === "'") {
    let i = index + 1;
    while (i < source.length) {
      if (source[i] === "\\") {
        i += 2;
        continue;
      }
      if (source[i] === "\n") {
        return { next: i, isComment: false, unterminated: true };
      }
      if (source[i] === ch) {
        return { next: i + 1, isComment: false };
      }
      i++;
    }
    return { next: source.length, isComment: false, unterminated: true };
  }
  if (ch === "`") {
    let i = index + 1;
    while (i < source.length) {
      if (source[i] === "\\") {
        i += 2;
        continue;
      }
      if (source[i] === "`") {
        return { next: i + 1, isComment: false };
      }
      if (source[i] === "$" && source[i + 1] === "{") {
        const closeBrace = findMatchingDelimiter(source, i + 1, "{", "}", "typescript");
        if (closeBrace === -1) {
          return { next: source.length, isComment: false, unterminated: true };
        }
        i = closeBrace + 1;
        continue;
      }
      i++;
    }
    return { next: source.length, isComment: false, unterminated: true };
  }
  return null;
}

function findMatchingDelimiter(
  source: string,
  openIndex: number,
  openChar: "(" | "[" | "{",
  closeChar: ")" | "]" | "}",
  runtime: Runtime
): number {
  if (source[openIndex] !== openChar) return -1;
  const stack: string[] = [closeChar];
  let i = openIndex + 1;
  while (i < source.length) {
    const skipped = skipStringOrComment(source, i, runtime);
    if (skipped) {
      if (skipped.unterminated) return -1;
      i = skipped.next;
      continue;
    }
    const ch = source[i];
    if (ch === "(") stack.push(")");
    else if (ch === "[") stack.push("]");
    else if (ch === "{") stack.push("}");
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) return -1;
      stack.pop();
      if (stack.length === 0) return i;
    }
    i++;
  }
  return -1;
}

function skipWhitespaceAndComments(source: string, index: number, runtime: Runtime): { next: number; unterminated?: boolean } {
  let i = index;
  while (i < source.length) {
    if (/\s/.test(source[i])) {
      i++;
      continue;
    }
    const skipped = skipStringOrComment(source, i, runtime);
    if (skipped && skipped.isComment) {
      if (skipped.unterminated) return { next: source.length, unterminated: true };
      i = skipped.next;
      continue;
    }
    break;
  }
  return { next: i };
}

function stripOuterCommentsAndWhitespace(raw: string, runtime: Runtime): string {
  const startRes = skipWhitespaceAndComments(raw, 0, runtime);
  const start = startRes.next;
  if (start >= raw.length) return "";
  let i = start;
  let lastTokenEnd = start;
  while (i < raw.length) {
    if (/\s/.test(raw[i])) {
      i++;
      continue;
    }
    const skipped = skipStringOrComment(raw, i, runtime);
    if (skipped) {
      if (!skipped.isComment) {
        lastTokenEnd = skipped.next;
      }
      i = skipped.next;
      continue;
    }
    i++;
    lastTokenEnd = i;
  }
  return raw.slice(start, lastTokenEnd);
}

function splitTopLevelArgs(raw: string, runtime: Runtime): { items: string[]; error?: string } {
  const items: string[] = [];
  const stack: string[] = [];
  let start = 0;
  let i = 0;
  while (i < raw.length) {
    const skipped = skipStringOrComment(raw, i, runtime);
    if (skipped) {
      if (skipped.unterminated) return { items: [], error: "unterminated string or comment" };
      i = skipped.next;
      continue;
    }
    const ch = raw[i];
    if (ch === "(") stack.push(")");
    else if (ch === "[") stack.push("]");
    else if (ch === "{") stack.push("}");
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        return { items: [], error: `unexpected '${ch}'` };
      }
      stack.pop();
    } else if (ch === "," && stack.length === 0) {
      const part = stripOuterCommentsAndWhitespace(raw.slice(start, i), runtime);
      if (part.length > 0) items.push(part);
      start = i + 1;
    }
    i++;
  }
  if (stack.length > 0) return { items: [], error: `missing closing '${stack[stack.length - 1]}'` };
  const tail = stripOuterCommentsAndWhitespace(raw.slice(start), runtime);
  if (tail.length > 0) items.push(tail);
  return { items };
}

function unescapeStringContent(content: string): string {
  return content.replace(/\\(.)/g, (_m, ch: string) => {
    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "\\":
        return "\\";
      case '"':
        return '"';
      case "'":
        return "'";
      default:
        return ch;
    }
  });
}

function parseStringLiteral(raw: string, runtime: Runtime): string | undefined {
  const trimmed = stripOuterCommentsAndWhitespace(raw, runtime);
  if (trimmed.length < 2) return undefined;
  const ch = trimmed[0];
  if (ch !== '"' && ch !== "'") return undefined;
  const skipped = skipStringOrComment(trimmed, 0, runtime);
  if (!skipped || skipped.isComment || skipped.unterminated || skipped.next !== trimmed.length) {
    return undefined;
  }
  if (runtime === "python" && trimmed.length >= 6 && trimmed[1] === ch && trimmed[2] === ch) {
    return unescapeStringContent(trimmed.slice(3, -3));
  }
  return unescapeStringContent(trimmed.slice(1, -1));
}

function parseNumberLiteral(raw: string, runtime: Runtime): number | undefined {
  const trimmed = stripOuterCommentsAndWhitespace(raw, runtime);
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return undefined;
  return Number(trimmed);
}

function parsePythonNodeAttrs(raw: string): { attrs: ParsedAttr[]; attrMap: Map<string, ParsedAttr>; error?: string } {
  const split = splitTopLevelArgs(raw, "python");
  if (split.error) return { attrs: [], attrMap: new Map(), error: split.error };

  const attrs: ParsedAttr[] = [];
  const attrMap = new Map<string, ParsedAttr>();
  for (const item of split.items) {
    const match = item.match(/^([A-Za-z_]\w*)\s*=\s*([\s\S]+)$/);
    if (!match) {
      return { attrs: [], attrMap: new Map(), error: `unsupported argument '${item}' in @aide.node(...)` };
    }
    const key = match[1];
    const rawValue = stripOuterCommentsAndWhitespace(match[2], "python");
    if (!rawValue) {
      return { attrs: [], attrMap: new Map(), error: `missing value for argument '${key}' in @aide.node(...)` };
    }
    const parsed: ParsedAttr = {
      key,
      rawKey: key,
      rawValue,
      stringValue: parseStringLiteral(rawValue, "python"),
      numberValue: parseNumberLiteral(rawValue, "python"),
    };
    attrs.push(parsed);
    attrMap.set(key, parsed);
  }
  const idAttr = attrMap.get("id");
  if (idAttr && idAttr.stringValue === undefined) {
    return { attrs: [], attrMap: new Map(), error: "@aide.node(...) 'id' must be a string literal" };
  }
  return { attrs, attrMap };
}

function findTopLevelColon(raw: string): number {
  const stack: string[] = [];
  let i = 0;
  while (i < raw.length) {
    const skipped = skipStringOrComment(raw, i, "typescript");
    if (skipped) {
      if (skipped.unterminated) return -1;
      i = skipped.next;
      continue;
    }
    const ch = raw[i];
    if (ch === "(") stack.push(")");
    else if (ch === "[") stack.push("]");
    else if (ch === "{") stack.push("}");
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) return -1;
      stack.pop();
    } else if (ch === ":" && stack.length === 0) {
      return i;
    }
    i++;
  }
  return -1;
}

function parseTypeScriptNodeAttrs(raw: string): { attrs: ParsedAttr[]; attrMap: Map<string, ParsedAttr>; error?: string } {
  const split = splitTopLevelArgs(raw, "typescript");
  if (split.error) return { attrs: [], attrMap: new Map(), error: split.error };

  const attrs: ParsedAttr[] = [];
  const attrMap = new Map<string, ParsedAttr>();
  for (const item of split.items) {
    if (item.startsWith("...")) {
      attrs.push({ rawEntry: item });
      continue;
    }
    const colonIdx = findTopLevelColon(item);
    if (colonIdx === -1) {
      if (/^[A-Za-z_$][\w$]*$/.test(item)) {
        const parsed: ParsedAttr = { key: item, rawKey: item, rawEntry: item, shorthand: true };
        attrs.push(parsed);
        attrMap.set(item, parsed);
        continue;
      }
      return { attrs: [], attrMap: new Map(), error: `unsupported property '${item}' in aide.node({...})` };
    }
    const rawKey = stripOuterCommentsAndWhitespace(item.slice(0, colonIdx), "typescript");
    const rawValue = stripOuterCommentsAndWhitespace(item.slice(colonIdx + 1), "typescript");
    if (!rawKey || !rawValue) {
      return { attrs: [], attrMap: new Map(), error: `malformed property '${item}' in aide.node({...})` };
    }
    let key: string | undefined;
    if (/^[A-Za-z_$][\w$]*$/.test(rawKey)) {
      key = rawKey;
    } else {
      key = parseStringLiteral(rawKey, "typescript");
    }
    if (!key) {
      // Computed property like [KEY]: value — keep verbatim
      attrs.push({ rawEntry: item });
      continue;
    }
    const parsed: ParsedAttr = {
      key,
      rawKey,
      rawValue,
      stringValue: parseStringLiteral(rawValue, "typescript"),
      numberValue: parseNumberLiteral(rawValue, "typescript"),
    };
    attrs.push(parsed);
    attrMap.set(key, parsed);
  }
  const idAttr = attrMap.get("id");
  if (!idAttr || idAttr.stringValue === undefined) {
    return { attrs: [], attrMap: new Map(), error: "aide.node({...}) requires a string literal 'id'" };
  }
  return { attrs, attrMap };
}

function parseEdgeArgs(raw: string, runtime: Runtime): { edge?: AgentGraphEdge; error?: string } {
  const split = splitTopLevelArgs(raw, runtime);
  if (split.error) return { error: split.error };
  if (split.items.length < 2 || split.items.length > 3) {
    return { error: `agent.connect(...) expected 2 or 3 arguments, found ${split.items.length}` };
  }
  const from = parseStringLiteral(split.items[0], runtime);
  const to = parseStringLiteral(split.items[1], runtime);
  if (from === undefined || to === undefined) {
    return { error: "agent.connect(...) requires string literal source and target node IDs" };
  }
  let condition: string | undefined;
  if (split.items.length === 3) {
    const third = split.items[2];
    if (runtime === "python") {
      const kwMatch = third.match(/^condition\s*=\s*([\s\S]+)$/);
      if (kwMatch) {
        condition = parseStringLiteral(kwMatch[1], "python");
        if (condition === undefined) {
          return { error: "agent.connect(...) 'condition' must be a string literal" };
        }
      } else {
        condition = parseStringLiteral(third, "python");
        if (condition === undefined) {
          return { error: `unsupported argument '${third}' in agent.connect(...)` };
        }
      }
    } else {
      condition = parseStringLiteral(third, "typescript");
      if (condition === undefined) {
        return { error: "agent.connect(...) condition argument must be a string literal" };
      }
    }
  }
  return { edge: { from, to, condition } };
}

function checkTrailingEdgeLine(source: string, afterCloseIndex: number, runtime: Runtime): { lineEnd: number; error?: string } {
  let i = afterCloseIndex;
  let seenSemicolon = false;
  while (i < source.length && source[i] !== "\n") {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === ";" && !seenSemicolon) {
      seenSemicolon = true;
      i++;
      continue;
    }
    const skipped = skipStringOrComment(source, i, runtime);
    if (skipped && skipped.isComment) {
      if (skipped.unterminated) {
        return { lineEnd: source.length, error: "unterminated comment after agent.connect(...)" };
      }
      i = skipped.next;
      continue;
    }
    // Unexpected trailing statement on the same line
    let end = i;
    while (end < source.length && source[end] !== "\n") end++;
    return { lineEnd: end, error: "unexpected trailing code on the same line as agent.connect(...)" };
  }
  return { lineEnd: i };
}

function scanManagedStatements(source: string, runtime: Runtime): ManagedStatement[] {
  const statements: ManagedStatement[] = [];
  let i = 0;

  while (i < source.length) {
    const skipped = skipStringOrComment(source, i, runtime);
    if (skipped) {
      i = skipped.next;
      continue;
    }

    // 1. Managed top-level agent.connect(...)
    if (
      isAtLineStart(source, i) &&
      source.startsWith("agent.connect", i) &&
      !isWordChar(source[i + "agent.connect".length])
    ) {
      const line = lineAtOffset(source, i);
      const startLine = line - 1;
      const ws = skipWhitespaceAndComments(source, i + "agent.connect".length, runtime);
      if (ws.unterminated || source[ws.next] !== "(") {
        statements.push({
          kind: "edge",
          line,
          startLine,
          endLine: startLine,
          error: "malformed agent.connect statement (missing '(')",
        });
        i = ws.next + 1;
        continue;
      }
      const openParen = ws.next;
      const closeParen = findMatchingDelimiter(source, openParen, "(", ")", runtime);
      if (closeParen === -1) {
        statements.push({
          kind: "edge",
          line,
          startLine,
          endLine: startLine,
          error: "unterminated agent.connect(...) call",
        });
        i = openParen + 1;
        continue;
      }
      const trailing = checkTrailingEdgeLine(source, closeParen + 1, runtime);
      const endLine = lineAtOffset(source, trailing.lineEnd) - 1;
      if (trailing.error) {
        statements.push({
          kind: "edge",
          line,
          startLine,
          endLine,
          error: trailing.error,
        });
        i = trailing.lineEnd;
        continue;
      }
      const parsed = parseEdgeArgs(source.slice(openParen + 1, closeParen), runtime);
      statements.push({
        kind: "edge",
        line,
        startLine,
        endLine,
        edge: parsed.edge,
        error: parsed.error,
      });
      i = trailing.lineEnd;
      continue;
    }

    // 2. Python @aide.node(...)
    if (
      runtime === "python" &&
      source.startsWith("@aide.node", i) &&
      !isWordChar(source[i + "@aide.node".length]) &&
      isOnlyIndentBefore(source, i)
    ) {
      const line = lineAtOffset(source, i);
      let openParen = i + "@aide.node".length;
      while (openParen < source.length && (source[openParen] === " " || source[openParen] === "\t")) {
        openParen++;
      }
      if (source[openParen] !== "(") {
        statements.push({
          kind: "node",
          line,
          closeLine: line,
          replaceStart: i,
          replaceEnd: openParen,
          attrs: [],
          attrMap: new Map(),
          error: "@aide.node decorator is missing '('",
        });
        i = openParen;
        continue;
      }
      const closeParen = findMatchingDelimiter(source, openParen, "(", ")", "python");
      if (closeParen === -1) {
        statements.push({
          kind: "node",
          line,
          closeLine: line,
          replaceStart: i,
          replaceEnd: openParen + 1,
          attrs: [],
          attrMap: new Map(),
          error: "unterminated @aide.node(...) decorator",
        });
        i = openParen + 1;
        continue;
      }
      const parsed = parsePythonNodeAttrs(source.slice(openParen + 1, closeParen));
      statements.push({
        kind: "node",
        line,
        closeLine: lineAtOffset(source, closeParen),
        replaceStart: i,
        replaceEnd: closeParen + 1,
        attrs: parsed.attrs,
        attrMap: parsed.attrMap,
        error: parsed.error,
      });
      i = closeParen + 1;
      continue;
    }

    // 3. TypeScript aide.node({ ... }, ...)
    if (
      runtime === "typescript" &&
      source.startsWith("aide.node", i) &&
      !isWordChar(source[i + "aide.node".length]) &&
      isOnlyIndentBefore(source, i)
    ) {
      const line = lineAtOffset(source, i);
      const ws = skipWhitespaceAndComments(source, i + "aide.node".length, "typescript");
      if (ws.unterminated || source[ws.next] !== "(") {
        i += "aide.node".length;
        continue;
      }
      const openParen = ws.next;
      const closeParen = findMatchingDelimiter(source, openParen, "(", ")", "typescript");
      if (closeParen === -1) {
        statements.push({
          kind: "node",
          line,
          closeLine: line,
          replaceStart: openParen,
          replaceEnd: openParen + 1,
          attrs: [],
          attrMap: new Map(),
          error: "unterminated aide.node(...) call",
        });
        i = openParen + 1;
        continue;
      }
      const argStart = skipWhitespaceAndComments(source, openParen + 1, "typescript");
      if (argStart.unterminated || source[argStart.next] !== "{") {
        statements.push({
          kind: "node",
          line,
          closeLine: line,
          replaceStart: openParen,
          replaceEnd: closeParen + 1,
          attrs: [],
          attrMap: new Map(),
          error: "aide.node(...) first argument must be an object literal",
        });
        i = openParen + 1;
        continue;
      }
      const openBrace = argStart.next;
      const closeBrace = findMatchingDelimiter(source, openBrace, "{", "}", "typescript");
      if (closeBrace === -1) {
        statements.push({
          kind: "node",
          line,
          closeLine: line,
          replaceStart: openBrace,
          replaceEnd: openBrace + 1,
          attrs: [],
          attrMap: new Map(),
          error: "unterminated object literal in aide.node({...})",
        });
        i = openBrace + 1;
        continue;
      }
      const parsed = parseTypeScriptNodeAttrs(source.slice(openBrace + 1, closeBrace));
      statements.push({
        kind: "node",
        line,
        closeLine: lineAtOffset(source, closeBrace),
        replaceStart: openBrace,
        replaceEnd: closeBrace + 1,
        attrs: parsed.attrs,
        attrMap: parsed.attrMap,
        error: parsed.error,
      });
      i = closeBrace + 1;
      continue;
    }

    i++;
  }

  return statements;
}

/**
 * Parses an agent source file (Python or TypeScript) into a canonical AgentGraph.
 * Recognizes:
 * - Python: @aide.node(id="...", kind="...", label="...", x=..., y=...) followed by def handler(...)
 *           agent.connect("from", "to", condition="...") (single-line or multi-line)
 * - TypeScript: aide.node({ id: "...", kind: "...", label: "...", x: ..., y: ... }, function handler(...) { ... })
 *               agent.connect("from", "to", "...") (single-line or multi-line)
 */
export function parseAgentGraphFromSource(
  agent: AgentConfig,
  source: string
): AgentGraph {
  const lines = source.split(/\r?\n/);
  const nodes: AgentGraphNode[] = [];
  const edges: AgentGraphEdge[] = [];
  const statements = scanManagedStatements(source, agent.runtime);

  for (const stmt of statements) {
    if (stmt.error) continue;
    if (stmt.kind === "edge") {
      if (stmt.edge) edges.push(stmt.edge);
      continue;
    }

    const getStr = (k: string) => stmt.attrMap.get(k)?.stringValue;
    const getNum = (k: string) => stmt.attrMap.get(k)?.numberValue;

    if (agent.runtime === "python") {
      const attrId = getStr("id");
      let handler = attrId || `node_${nodes.length + 1}`;
      let defLine = stmt.line;
      for (let j = stmt.closeLine; j < Math.min(stmt.closeLine + 5, lines.length); j++) {
        const defMatch = lines[j].match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/);
        if (defMatch) {
          handler = defMatch[1];
          defLine = j + 1;
          break;
        }
      }
      const kindStr = getStr("kind");
      const kind = VALID_KINDS.has(kindStr as AgentNodeKind) ? (kindStr as AgentNodeKind) : "model";
      const xNum = getNum("x");
      const yNum = getNum("y");
      nodes.push({
        id: attrId || handler,
        label: getStr("label") || handler,
        kind,
        handler,
        description: getStr("description"),
        model: getStr("model"),
        tool: getStr("tool"),
        line: defLine,
        position: {
          x: xNum !== undefined ? xNum : 80 + nodes.length * 240,
          y: yNum !== undefined ? yNum : 120,
        },
      });
    } else {
      const attrId = getStr("id");
      const kindStr = getStr("kind");
      const kind = VALID_KINDS.has(kindStr as AgentNodeKind) ? (kindStr as AgentNodeKind) : "model";
      const handler = getStr("handler") || attrId || `node_${nodes.length + 1}`;
      const xNum = getNum("x");
      const yNum = getNum("y");
      nodes.push({
        id: attrId || handler,
        label: getStr("label") || handler,
        kind,
        handler,
        description: getStr("description"),
        model: getStr("model"),
        tool: getStr("tool"),
        line: stmt.line,
        position: {
          x: xNum !== undefined ? xNum : 80 + nodes.length * 240,
          y: yNum !== undefined ? yNum : 120,
        },
      });
    }
  }

  return {
    agentId: agent.id,
    entryFile: agent.entry,
    runtime: agent.runtime,
    nodes,
    edges,
  };
}

export function loadAgentGraph(rootDir: string, agent: AgentConfig): AgentGraph {
  const absPath = path.resolve(rootDir, agent.entry);
  if (!fs.existsSync(absPath)) {
    return {
      agentId: agent.id,
      entryFile: agent.entry,
      runtime: agent.runtime,
      nodes: [],
      edges: [],
    };
  }
  const source = fs.readFileSync(absPath, "utf8");
  return parseAgentGraphFromSource(agent, source);
}

/**
 * Losslessly syncs canvas changes (node additions, label/kind/position edits, edge updates)
 * back into the Python or TypeScript source file while preserving all user implementation code.
 */
export function syncAgentGraphToSource(
  graph: AgentGraph,
  existingSource: string
): string {
  if (graph.runtime === "python") {
    return syncPythonGraph(graph, existingSource);
  }
  return syncTypeScriptGraph(graph, existingSource);
}

function desiredManagedValues(node: AgentGraphNode): Record<string, { formatted: string; stringValue?: string; numberValue?: number } | undefined> {
  const x = Math.round(node.position.x);
  const y = Math.round(node.position.y);
  return {
    id: { formatted: quote(node.id), stringValue: node.id },
    kind: { formatted: quote(node.kind), stringValue: node.kind },
    label: { formatted: quote(node.label), stringValue: node.label },
    tool: node.tool ? { formatted: quote(node.tool), stringValue: node.tool } : undefined,
    model: node.model ? { formatted: quote(node.model), stringValue: node.model } : undefined,
    description: node.description ? { formatted: quote(node.description), stringValue: node.description } : undefined,
    x: { formatted: String(x), numberValue: x },
    y: { formatted: String(y), numberValue: y },
  };
}

function buildPythonDecorator(node: AgentGraphNode, previous: ParsedAttr[] = []): string {
  const desired = desiredManagedValues(node);
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const attr of previous) {
    if (!attr.key) continue;
    seen.add(attr.key);
    if (!MANAGED_NODE_KEY_SET.has(attr.key)) {
      parts.push(`${attr.key}=${attr.rawValue}`);
      continue;
    }
    const target = desired[attr.key];
    if (!target) continue;
    if (
      (target.stringValue !== undefined && attr.stringValue === target.stringValue) ||
      (target.numberValue !== undefined && attr.numberValue === target.numberValue)
    ) {
      parts.push(`${attr.key}=${attr.rawValue}`);
    } else {
      parts.push(`${attr.key}=${target.formatted}`);
    }
  }

  for (const key of MANAGED_NODE_KEYS) {
    if (seen.has(key)) continue;
    const target = desired[key];
    if (target) parts.push(`${key}=${target.formatted}`);
  }

  return `@aide.node(${parts.join(", ")})`;
}

function buildTypeScriptAttrs(node: AgentGraphNode, previous: ParsedAttr[] = []): string {
  const desired = desiredManagedValues(node);
  const seen = new Set<string>();
  const parts: string[] = [];

  for (const attr of previous) {
    if (!attr.key) {
      if (attr.rawEntry) parts.push(attr.rawEntry);
      continue;
    }
    seen.add(attr.key);
    if (!MANAGED_NODE_KEY_SET.has(attr.key)) {
      if (attr.shorthand && attr.rawEntry) {
        parts.push(attr.rawEntry);
      } else {
        parts.push(`${attr.rawKey ?? attr.key}: ${attr.rawValue}`);
      }
      continue;
    }
    const target = desired[attr.key];
    if (!target) continue;
    const outKey = attr.rawKey ?? attr.key;
    if (
      (target.stringValue !== undefined && attr.stringValue === target.stringValue) ||
      (target.numberValue !== undefined && attr.numberValue === target.numberValue)
    ) {
      parts.push(`${outKey}: ${attr.rawValue}`);
    } else {
      parts.push(`${outKey}: ${target.formatted}`);
    }
  }

  for (const key of MANAGED_NODE_KEYS) {
    if (seen.has(key)) continue;
    const target = desired[key];
    if (target) parts.push(`${key}: ${target.formatted}`);
  }

  return `{ ${parts.join(", ")} }`;
}

const EDGE_MARKER = "# --- AIDE Graph Edges ---";

function assertReadableStatements(statements: ManagedStatement[], entryFile: string): void {
  const file = entryFile || "<source>";
  for (const stmt of statements) {
    if (stmt.error) {
      throw new Error(`Cannot save graph: unreadable managed statement in ${file}:${stmt.line}: ${stmt.error}`);
    }
  }
}

function applyReplacements(source: string, replacements: Array<{ start: number; end: number; text: string }>): string {
  if (replacements.length === 0) return source;
  const sorted = [...replacements].sort((a, b) => b.start - a.start);
  let out = source;
  for (const rep of sorted) {
    out = out.slice(0, rep.start) + rep.text + out.slice(rep.end);
  }
  return out;
}

/**
 * Replaces the managed (top-level) `agent.connect` statements (single-line or multi-line)
 * in place. Indented calls belong to user code and are left untouched.
 */
function syncEdges(
  lines: string[],
  edgeSpans: Array<{ startLine: number; endLine: number }>,
  edgeLines: string[],
  marker?: string
): string[] {
  const managedLineIndices = new Set<number>();
  for (const span of edgeSpans) {
    for (let l = span.startLine; l <= span.endLine; l++) {
      managedLineIndices.add(l);
    }
  }
  const isManagedLine = (idx: number) =>
    managedLineIndices.has(idx) || (marker !== undefined && lines[idx].trim() === marker);

  let first = -1;
  for (let i = 0; i < lines.length; i++) {
    if (isManagedLine(i)) {
      first = i;
      break;
    }
  }

  const kept: string[] = [];
  let insertAt = -1;
  lines.forEach((line, i) => {
    if (i === first) insertAt = kept.length;
    if (isManagedLine(i)) return;
    kept.push(line);
  });

  const block = marker !== undefined ? [marker, ...edgeLines] : edgeLines;
  if (insertAt === -1) {
    while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
    return [...kept, "", ...block, ""];
  }
  kept.splice(insertAt, 0, ...block);
  return kept;
}

/** Inserts newly scaffolded node blocks before the edge block. */
function insertBeforeEdges(
  lines: string[],
  edgeSpans: Array<{ startLine: number; endLine: number }>,
  added: string[],
  marker?: string
): { lines: string[]; edgeSpans: Array<{ startLine: number; endLine: number }> } {
  if (added.length === 0) return { lines, edgeSpans };
  let idx = lines.length;
  if (marker !== undefined) {
    const markerIdx = lines.findIndex((l) => l.trim() === marker);
    if (markerIdx !== -1 && markerIdx < idx) idx = markerIdx;
  }
  for (const span of edgeSpans) {
    if (span.startLine < idx) idx = span.startLine;
  }
  const head = lines.slice(0, idx);
  const origHeadLen = head.length;
  while (head.length > 0 && head[head.length - 1].trim() === "") head.pop();
  const nextLines = [...head, ...added, "", ...lines.slice(idx)];
  const delta = head.length + added.length + 1 - origHeadLen;
  const shiftedSpans = edgeSpans.map((span) =>
    span.startLine >= idx
      ? { startLine: span.startLine + delta, endLine: span.endLine + delta }
      : span
  );
  return { lines: nextLines, edgeSpans: shiftedSpans };
}

const pendingReview = (id: string) =>
  `Human review "${id}" is not implemented: replace this block with a step that waits for a person's decision`;

function syncPythonGraph(graph: AgentGraph, existingSource: string): string {
  const statements = scanManagedStatements(existingSource, "python");
  assertReadableStatements(statements, graph.entryFile);

  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  // 1. Update existing decorators in place (preserving handler bodies, extra args & comments)
  for (const stmt of statements) {
    if (stmt.kind !== "node") continue;
    const id = stmt.attrMap.get("id")?.stringValue;
    const node = id ? nodeById.get(id) : undefined;
    if (!node) continue;
    existingNodeIds.add(node.id);
    replacements.push({
      start: stmt.replaceStart,
      end: stmt.replaceEnd,
      text: buildPythonDecorator(node, stmt.attrs),
    });
  }

  const afterNodeUpdates = applyReplacements(existingSource, replacements);
  const updatedStatements = scanManagedStatements(afterNodeUpdates, "python");
  const edgeSpans = updatedStatements
    .filter((s): s is ParsedEdgeStatement => s.kind === "edge")
    .map((s) => ({ startLine: s.startLine, endLine: s.endLine }));

  // 2. Scaffold nodes added on the canvas
  const added: string[] = [];
  for (const node of graph.nodes.filter((n) => !existingNodeIds.has(n.id))) {
    const fnName = node.handler.replace(/[^a-zA-Z0-9_]/g, "_");
    // A human review must never approve by itself: the scaffold stops the run until someone implements the wait.
    const body =
      node.kind === "human_in_loop"
        ? `    raise NotImplementedError(${quote(pendingReview(node.id))})`
        : `    return {**state, ${quote(`${node.id}_status`)}: "ok"}`;
    added.push(
      "",
      "",
      buildPythonDecorator(node),
      `def ${fnName}(state: dict) -> dict:`,
      `    """Auto-scaffolded from AIDE Canvas (${node.kind})."""`,
      body
    );
  }

  // 3. Rewrite edge connections where they already are
  const edgeLines = graph.edges.map((e) => {
    const cond = e.condition ? `, condition=${quote(e.condition)}` : "";
    return `agent.connect(${quote(e.from)}, ${quote(e.to)}${cond})`;
  });
  const withAdded = insertBeforeEdges(afterNodeUpdates.split(/\r?\n/), edgeSpans, added, EDGE_MARKER);
  return syncEdges(withAdded.lines, withAdded.edgeSpans, edgeLines, EDGE_MARKER).join("\n");
}

function syncTypeScriptGraph(graph: AgentGraph, existingSource: string): string {
  const statements = scanManagedStatements(existingSource, "typescript");
  assertReadableStatements(statements, graph.entryFile);

  const existingNodeIds = new Set<string>();
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const stmt of statements) {
    if (stmt.kind !== "node") continue;
    const id = stmt.attrMap.get("id")?.stringValue;
    const node = id ? nodeById.get(id) : undefined;
    if (!node) continue;
    existingNodeIds.add(node.id);
    replacements.push({
      start: stmt.replaceStart,
      end: stmt.replaceEnd,
      text: buildTypeScriptAttrs(node, stmt.attrs),
    });
  }

  const afterNodeUpdates = applyReplacements(existingSource, replacements);
  const updatedStatements = scanManagedStatements(afterNodeUpdates, "typescript");
  const edgeSpans = updatedStatements
    .filter((s): s is ParsedEdgeStatement => s.kind === "edge")
    .map((s) => ({ startLine: s.startLine, endLine: s.endLine }));

  const added: string[] = [];
  for (const n of graph.nodes.filter((x) => !existingNodeIds.has(x.id))) {
    const handler =
      n.kind === "human_in_loop"
        ? `async () => { throw new Error(${quote(pendingReview(n.id))}); }`
        : `async (state) => ({ ...state, ${quote(n.id)}: "ok" })`;
    added.push("", `aide.node(${buildTypeScriptAttrs(n)}, ${handler});`);
  }

  const edgeLines = graph.edges.map((e) => {
    const cond = e.condition ? `, ${quote(e.condition)}` : "";
    return `agent.connect(${quote(e.from)}, ${quote(e.to)}${cond});`;
  });
  const withAdded = insertBeforeEdges(afterNodeUpdates.split(/\r?\n/), edgeSpans, added);
  return syncEdges(withAdded.lines, withAdded.edgeSpans, edgeLines).join("\n");
}

export function writeAgentGraphToDisk(rootDir: string, graph: AgentGraph): string {
  const absPath = path.resolve(rootDir, graph.entryFile);
  const existing = fs.existsSync(absPath) ? fs.readFileSync(absPath, "utf8") : "";
  const updated = syncAgentGraphToSource(graph, existing);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, updated, "utf8");
  return updated;
}

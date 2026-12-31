import http from "node:http";
import path from "node:path";

export function readBody(req: http.IncomingMessage): Promise<string> {
  req.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

export function safeResolve(rootDir: string, relPath: string): string {
  const resolved = path.resolve(rootDir, relPath);
  const rel = path.relative(path.resolve(rootDir), resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Rejects cross-site requests and DNS rebinding against the local API. */
export function isTrustedRequest(req: http.IncomingMessage, boundHost: string): boolean {
  const hostHeader = req.headers.host ?? "";
  const hostname = hostHeader.replace(/:\d+$/, "");
  if (LOOPBACK_HOSTS.has(boundHost) && !LOOPBACK_HOSTS.has(hostname)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${hostHeader}`;
}

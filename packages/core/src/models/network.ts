import type { LoadedAideProject } from "../types.js";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Enforces the manifest's network policy. Loopback is always allowed; in
 * `closed` and `allowlist` modes anything else must be under an allowed endpoint.
 */
export function assertEndpointAllowed(project: LoadedAideProject, url: string): void {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error(`Unsupported protocol "${target.protocol}" (only http/https)`);
  }
  if (LOOPBACK.has(target.hostname)) return;
  const mode = project.manifest.network?.mode ?? "closed";
  if (mode === "open") return;
  const allowed = (project.manifest.network?.allowedEndpoints ?? []).some((entry) => {
    const base = new URL(entry);
    const prefix = base.pathname.replace(/\/+$/, "");
    return base.origin === target.origin && (target.pathname === prefix || target.pathname.startsWith(`${prefix}/`));
  });
  if (!allowed) {
    throw new Error(
      `Blocked by network.mode "${mode}": ${target.origin} is not in network.allowedEndpoints`
    );
  }
}

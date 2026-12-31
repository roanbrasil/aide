import type http from "node:http";
import type { CollabWorkspaceSession, NotebookKernel, createDefaultPluginRegistry } from "@aide-ide/core";
import type { liveStudio } from "../live.js";

/** Returned by a route group when the request belongs to another group. */
export const NOT_HANDLED = Symbol("not handled");

export interface RouteContext {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  urlObj: URL;
  pathname: string;
  projectDir: string;
  port: number;
  host: string;
  registry: ReturnType<typeof createDefaultPluginRegistry>;
  token: string;
  kernels: Map<string, NotebookKernel>;
  collab: CollabWorkspaceSession;
  live: ReturnType<typeof liveStudio>;
}

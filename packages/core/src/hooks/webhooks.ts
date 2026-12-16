import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { assertEndpointAllowed } from "../models/network.js";
import { defaultSecretStore } from "../secrets/store.js";
import { runFlow } from "../flows/engine.js";

export interface OutboundWebhookSpec {
  id: string;
  url: string;
  events: string[]; // e.g. ["eval.failed", "deploy.promoted", "*"]
  secretKey?: string; // SecretStore key for HMAC-SHA256 signing
  enabled?: boolean;
  maxRetries?: number;
  headers?: Record<string, string>;
}

export interface InboundWebhookSpec {
  id: string;
  description?: string;
  secretKey?: string; // SecretStore key for verifying incoming X-AIDE-Signature-256
  targetFlowId?: string;
  enabled?: boolean;
}

export interface WebhooksConfig {
  apiVersion: "aide/v1";
  outbound: OutboundWebhookSpec[];
  inbound: InboundWebhookSpec[];
}

export interface WebhookDeliveryRecord {
  deliveryId: string;
  webhookId: string;
  direction: "outbound" | "inbound";
  event: string;
  url?: string;
  status: number;
  ok: boolean;
  attempts: number;
  latencyMs: number;
  error?: string;
  timestamp: string;
}

function getWebhooksConfigPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), "hooks", "webhooks.yaml");
}

function getDeliveriesLogPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "webhooks", "deliveries.jsonl");
}

export function loadWebhooksConfig(rootDir: string): WebhooksConfig {
  const file = getWebhooksConfigPath(rootDir);
  if (!fs.existsSync(file)) {
    return { apiVersion: "aide/v1", outbound: [], inbound: [] };
  }
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as Partial<WebhooksConfig> | null;
  return {
    apiVersion: "aide/v1",
    outbound: Array.isArray(parsed?.outbound) ? parsed.outbound : [],
    inbound: Array.isArray(parsed?.inbound) ? parsed.inbound : [],
  };
}

export function saveWebhooksConfig(rootDir: string, cfg: WebhooksConfig): string {
  const file = getWebhooksConfigPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(cfg), "utf8");
  return file;
}

export function registerOutboundWebhook(
  rootDir: string,
  spec: OutboundWebhookSpec,
  secretValue?: string
): WebhooksConfig {
  const cfg = loadWebhooksConfig(rootDir);
  const secretKey = spec.secretKey ?? (secretValue ? `webhook.outbound.${spec.id}` : undefined);
  if (secretValue && secretKey) {
    defaultSecretStore.setSecret(secretKey, secretValue);
  }
  cfg.outbound = cfg.outbound.filter((w) => w.id !== spec.id);
  cfg.outbound.push({ ...spec, secretKey, enabled: spec.enabled ?? true });
  saveWebhooksConfig(rootDir, cfg);
  return cfg;
}

export function registerInboundWebhook(
  rootDir: string,
  spec: InboundWebhookSpec,
  secretValue?: string
): WebhooksConfig {
  const cfg = loadWebhooksConfig(rootDir);
  const secretKey = spec.secretKey ?? (secretValue ? `webhook.inbound.${spec.id}` : undefined);
  if (secretValue && secretKey) {
    defaultSecretStore.setSecret(secretKey, secretValue);
  }
  cfg.inbound = cfg.inbound.filter((w) => w.id !== spec.id);
  cfg.inbound.push({ ...spec, secretKey, enabled: spec.enabled ?? true });
  saveWebhooksConfig(rootDir, cfg);
  return cfg;
}

/** Computes `sha256=<hex>` HMAC signature over a raw payload body. */
export function signWebhookPayload(rawBody: string, secret: string): string {
  const mac = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return `sha256=${mac}`;
}

/** Constant-time verification of `X-AIDE-Signature-256`. */
export function verifyWebhookSignature(rawBody: string, secret: string, signatureHeader: string | undefined): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = signWebhookPayload(rawBody, secret);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function logDelivery(rootDir: string, rec: WebhookDeliveryRecord): void {
  const file = getDeliveriesLogPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(rec)}\n`, "utf8");
}

export function listWebhookDeliveries(rootDir: string, limit = 50): WebhookDeliveryRecord[] {
  const file = getDeliveriesLogPath(rootDir);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  return lines
    .slice(-limit)
    .reverse()
    .map((l) => JSON.parse(l) as WebhookDeliveryRecord);
}

/**
 * Dispatches an event to all matching enabled outbound webhooks in `hooks/webhooks.yaml`,
 * enforcing `assertEndpointAllowed`, signing with HMAC-SHA256, and retrying on failure.
 */
export async function dispatchOutboundWebhooks(
  project: LoadedAideProject,
  event: string,
  payload: Record<string, unknown>
): Promise<WebhookDeliveryRecord[]> {
  const cfg = loadWebhooksConfig(project.rootDir);
  const matching = cfg.outbound.filter(
    (w) => w.enabled !== false && (w.events.includes("*") || w.events.includes(event))
  );

  const records: WebhookDeliveryRecord[] = [];
  for (const hook of matching) {
    const deliveryId = `whd_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const body = JSON.stringify({ deliveryId, event, project: project.manifest.name, timestamp: new Date().toISOString(), payload });
    const start = Date.now();
    const maxRetries = Math.max(0, hook.maxRetries ?? 1);

    try {
      assertEndpointAllowed(project, hook.url);
    } catch (err) {
      const rec: WebhookDeliveryRecord = {
        deliveryId,
        webhookId: hook.id,
        direction: "outbound",
        event,
        url: hook.url,
        status: 0,
        ok: false,
        attempts: 0,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
        timestamp: new Date().toISOString(),
      };
      logDelivery(project.rootDir, rec);
      records.push(rec);
      continue;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-AIDE-Event": event,
      "X-AIDE-Delivery": deliveryId,
      ...(hook.headers ?? {}),
    };
    const secret = hook.secretKey ? defaultSecretStore.resolveSecret(hook.secretKey) : undefined;
    if (secret) {
      headers["X-AIDE-Signature-256"] = signWebhookPayload(body, secret);
    }

    let status = 0;
    let ok = false;
    let error: string | undefined;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      attempts = attempt;
      try {
        const res = await fetch(hook.url, { method: "POST", headers, body, redirect: "error" });
        status = res.status;
        ok = res.ok;
        if (ok) {
          error = undefined;
          break;
        }
        error = `HTTP ${res.status}`;
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }

    const rec: WebhookDeliveryRecord = {
      deliveryId,
      webhookId: hook.id,
      direction: "outbound",
      event,
      url: hook.url,
      status,
      ok,
      attempts,
      latencyMs: Date.now() - start,
      error,
      timestamp: new Date().toISOString(),
    };
    logDelivery(project.rootDir, rec);
    records.push(rec);
  }

  return records;
}

/**
 * Handles an incoming webhook request (`POST /api/webhooks/in/:hookId`), verifying
 * its HMAC-SHA256 signature if configured and triggering its target flow if mapped.
 */
export function handleInboundWebhook(
  project: LoadedAideProject,
  hookId: string,
  rawBody: string,
  signatureHeader?: string
): { ok: boolean; status: number; error?: string; flowResult?: unknown } {
  const cfg = loadWebhooksConfig(project.rootDir);
  const hook = cfg.inbound.find((h) => h.id === hookId && h.enabled !== false);
  if (!hook) {
    return { ok: false, status: 404, error: `Inbound webhook "${hookId}" not found or disabled.` };
  }

  if (hook.secretKey) {
    const secret = defaultSecretStore.resolveSecret(hook.secretKey);
    if (!secret || !verifyWebhookSignature(rawBody, secret, signatureHeader)) {
      logDelivery(project.rootDir, {
        deliveryId: `whin_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        webhookId: hook.id,
        direction: "inbound",
        event: "inbound.rejected",
        status: 401,
        ok: false,
        attempts: 1,
        latencyMs: 0,
        error: "Invalid HMAC-SHA256 signature",
        timestamp: new Date().toISOString(),
      });
      return { ok: false, status: 401, error: "Invalid webhook signature." };
    }
  }

  let parsedPayload: Record<string, unknown> = {};
  try {
    parsedPayload = JSON.parse(rawBody || "{}") as Record<string, unknown>;
  } catch {
    parsedPayload = { raw: rawBody };
  }

  let flowResult: unknown;
  if (hook.targetFlowId) {
    flowResult = runFlow(project, hook.targetFlowId, parsedPayload);
  }

  logDelivery(project.rootDir, {
    deliveryId: `whin_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    webhookId: hook.id,
    direction: "inbound",
    event: hook.targetFlowId ? `flow:${hook.targetFlowId}` : "inbound.received",
    status: 200,
    ok: true,
    attempts: 1,
    latencyMs: 0,
    timestamp: new Date().toISOString(),
  });

  return { ok: true, status: 200, flowResult };
}

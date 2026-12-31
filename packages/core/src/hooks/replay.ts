import crypto from "node:crypto";

export interface SignedWebhookPayload {
  payload: string;
  signatureHeader: string;
  algorithm: "hmac-sha256";
  timestamp: string;
}

/**
 * Computes a real `X-AIDE-Signature-256` HMAC-SHA256 signature for testing or replaying inbound webhooks.
 */
export function createSignedWebhookPayload(payload: string | Record<string, unknown>, secret: string): SignedWebhookPayload {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const digest = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return {
    payload: body,
    signatureHeader: `sha256=${digest}`,
    algorithm: "hmac-sha256",
    timestamp: new Date().toISOString(),
  };
}

/**
 * Constant-time verification of a `X-AIDE-Signature-256` header against a payload and secret.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function verifySignedWebhookPayload(
  payload: string,
  signatureHeader: string,
  secret: string
): boolean {
  const expected = createSignedWebhookPayload(payload, secret).signatureHeader;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

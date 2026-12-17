import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "edited" | "expired";

export interface ApprovalRequest {
  id: string;
  runId: string;
  agentId: string;
  nodeId: string;
  reason: string;
  input: unknown;
  proposedOutput: unknown;
  editedOutput?: unknown;
  status: ApprovalStatus;
  reviewer?: string;
  comment?: string;
  createdAt: string;
  expiresAt?: string;
  decidedAt?: string;
}

export interface CreateApprovalInput {
  runId: string;
  agentId: string;
  nodeId: string;
  reason?: string;
  input: unknown;
  proposedOutput: unknown;
  timeoutMs?: number;
}

export interface ApprovalDecisionInput {
  decision: "approved" | "rejected" | "edited";
  reviewer: string;
  editedOutput?: unknown;
  comment?: string;
}

/**
 * Durable Human-in-the-Loop Approval Queue (#75).
 * Persists pending & decided approvals to `.aide/runs/approvals.json` so paused
 * runs survive restarts and every decision is recorded in run history.
 */
export class ApprovalQueue {
  private readonly storePath: string;

  constructor(rootDir: string) {
    this.storePath = path.join(path.resolve(rootDir), ".aide", "runs", "approvals.json");
  }

  private readAll(): ApprovalRequest[] {
    if (!fs.existsSync(this.storePath)) return [];
    const items = JSON.parse(fs.readFileSync(this.storePath, "utf8"));
    if (!Array.isArray(items)) throw new Error("Invalid approval queue");
    return items as ApprovalRequest[];
  }

  private exclusive<T>(fn: () => T): T {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
    const lock = this.storePath + ".lock";
    const fd = fs.openSync(lock, "wx", 0o600);
    try {
      return fn();
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }

  private writeAll(items: ApprovalRequest[]): void {
    const temp = this.storePath + "." + crypto.randomUUID();
    fs.writeFileSync(temp, JSON.stringify(items, null, 2), { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, this.storePath);
  }

  private expireOverdue(items: ApprovalRequest[], nowMs = Date.now()): boolean {
    let changed = false;
    for (const item of items) {
      if (item.status === "pending" && item.expiresAt && Date.parse(item.expiresAt) <= nowMs) {
        item.status = "expired";
        item.decidedAt = new Date(nowMs).toISOString();
        changed = true;
      }
    }
    return changed;
  }

  requestApproval(req: CreateApprovalInput): ApprovalRequest {
    return this.exclusive(() => {
      const items = this.readAll();
      const now = Date.now();
      const record: ApprovalRequest = {
        id: `apr_${now}_${crypto.randomBytes(3).toString("hex")}`,
        runId: req.runId,
        agentId: req.agentId,
        nodeId: req.nodeId,
        reason: req.reason ?? "Human review required before continuing",
        input: req.input,
        proposedOutput: req.proposedOutput,
        status: "pending",
        createdAt: new Date(now).toISOString(),
        ...(req.timeoutMs ? { expiresAt: new Date(now + req.timeoutMs).toISOString() } : {}),
      };
      items.unshift(record);
      this.writeAll(items);
      return record;
    });
  }

  decideApproval(id: string, input: ApprovalDecisionInput): ApprovalRequest {
    return this.exclusive(() => {
      const items = this.readAll();
      this.expireOverdue(items);
      const target = items.find((i) => i.id === id);
      if (!target) throw new Error(`Approval "${id}" not found`);
      if (target.status !== "pending") {
        throw new Error(`Approval "${id}" is already ${target.status}`);
      }
      if (!["approved", "rejected", "edited"].includes(input.decision) ||
          typeof input.reviewer !== "string" || !input.reviewer.trim()) {
        throw new Error("A valid decision and reviewer are required");
      }
      target.status = input.decision;
      target.reviewer = input.reviewer;
      target.comment = input.comment;
      if (input.decision === "edited") {
        target.editedOutput = input.editedOutput;
      }
      target.decidedAt = new Date().toISOString();
      this.writeAll(items);
      return target;
    });
  }

  listApprovals(status?: ApprovalStatus, nowMs = Date.now()): ApprovalRequest[] {
    return this.exclusive(() => {
      const items = this.readAll();
      if (this.expireOverdue(items, nowMs)) {
        this.writeAll(items);
      }
      return status ? items.filter((i) => i.status === status) : items;
    });
  }

  getApproval(id: string, nowMs = Date.now()): ApprovalRequest | undefined {
    return this.listApprovals(undefined, nowMs).find((i) => i.id === id);
  }
}

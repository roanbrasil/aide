import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";
import { ApprovalQueue } from "../approvals/queue.js";

export type CoworkerActionLevel = "read_only" | "draft" | "act_after_approval" | "auto_limited";
export type CoworkerTemplateId =
  | "inbox-triage"
  | "daily-briefing"
  | "meeting-scheduler"
  | "follow-up-reminder"
  | "ticket-triage";

export interface CoworkerMessage {
  id: string;
  sender: string;
  subject: string;
  body: string;
  receivedAt: string;
  deadline?: string;
  project?: string;
}

export interface PriorityRule {
  id: string;
  matchSender?: string;
  matchKeyword?: string;
  hasDeadline?: boolean;
  priority: "urgent" | "high" | "normal" | "low";
  reason: string;
}

export interface ProposedCoworkerAction {
  id: string;
  messageId: string;
  kind: "send_message" | "create_meeting" | "delete" | "draft_reply" | "tag";
  summary: string;
  status: "executed" | "waiting_approval" | "blocked_injection" | "dry_run" | "blocked_level";
  approvalId?: string;
  reason: string;
}

export interface CoworkerDigestItem {
  messageId: string;
  sender: string;
  subject: string;
  priority: "urgent" | "high" | "normal" | "low";
  priorityReason: string;
  injectionDetected: boolean;
  proposedAction?: ProposedCoworkerAction;
}

export interface CoworkerDigest {
  runId: string;
  ts: string;
  template: CoworkerTemplateId;
  actionLevel: CoworkerActionLevel;
  dryRun: boolean;
  paused: boolean;
  readCount: number;
  needsAttention: CoworkerDigestItem[];
  waitingApproval: ProposedCoworkerAction[];
  done: ProposedCoworkerAction[];
  blockedInjections: number;
}

export interface CoworkerState {
  paused: boolean;
  revokedAt?: string;
  lastRunAt?: string;
  digests: CoworkerDigest[];
}

export const COWORKER_TEMPLATES: Record<CoworkerTemplateId, { name: string; description: string; defaultLevel: CoworkerActionLevel }> = {
  "inbox-triage": {
    name: "Inbox Triage",
    description: "Classify incoming messages by sender, deadline, and project with explainable priorities",
    defaultLevel: "draft",
  },
  "daily-briefing": {
    name: "Daily Briefing",
    description: "Assemble a morning digest of what needs attention, pending approvals, and completed tasks",
    defaultLevel: "read_only",
  },
  "meeting-scheduler": {
    name: "Meeting Scheduler",
    description: "Propose meeting slots and draft invites (requires approval before sending/accepting)",
    defaultLevel: "act_after_approval",
  },
  "follow-up-reminder": {
    name: "Follow-up Reminder",
    description: "Track overdue threads and draft polite follow-ups",
    defaultLevel: "draft",
  },
  "ticket-triage": {
    name: "Ticket Triage",
    description: "Prioritize support/FDE tickets and route urgent issues to the team",
    defaultLevel: "act_after_approval",
  },
};

const SENSITIVE_ACTIONS = new Set<ProposedCoworkerAction["kind"]>(["send_message", "create_meeting", "delete"]);

function statePath(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "coworker.json");
}

export function loadCoworkerState(rootDir: string): CoworkerState {
  const file = statePath(rootDir);
  if (!fs.existsSync(file)) return { paused: false, digests: [] };
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as CoworkerState;
  } catch {
    return { paused: false, digests: [] };
  }
}

function saveCoworkerState(rootDir: string, st: CoworkerState): void {
  const file = statePath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(st, null, 2), "utf8");
}

/** One-click Pause All / Revoke Access for Co-worker automations (#135). */
export function setCoworkerPaused(rootDir: string, paused: boolean, revoke = false): CoworkerState {
  const st = loadCoworkerState(rootDir);
  st.paused = paused;
  if (revoke) st.revokedAt = new Date().toISOString();
  saveCoworkerState(rootDir, st);
  return st;
}

function classifyPriority(msg: CoworkerMessage, rules: PriorityRule[]): { priority: CoworkerDigestItem["priority"]; reason: string } {
  const text = `${msg.subject} ${msg.body}`.toLowerCase();
  for (const r of rules) {
    if (r.matchSender && msg.sender.toLowerCase().includes(r.matchSender.toLowerCase())) {
      return { priority: r.priority, reason: r.reason };
    }
    if (r.hasDeadline && msg.deadline) {
      return { priority: r.priority, reason: r.reason };
    }
    if (r.matchKeyword && text.includes(r.matchKeyword.toLowerCase())) {
      return { priority: r.priority, reason: r.reason };
    }
  }
  if (msg.deadline) return { priority: "high", reason: `Has explicit deadline (${msg.deadline})` };
  return { priority: "normal", reason: "Standard incoming message" };
}

/**
 * Evaluates a single co-worker action against untrusted-input prompt-injection
 * guards, action level, dry-run mode, and durable ApprovalQueue (#135).
 */
export function evaluateCoworkerAction(
  rootDir: string,
  action: Omit<ProposedCoworkerAction, "id" | "status" | "approvalId" | "reason">,
  options: {
    actionLevel: CoworkerActionLevel;
    dryRun?: boolean;
    injectionDetected?: boolean;
  }
): ProposedCoworkerAction {
  const id = `cw-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

  // 1. Prompt injection inside untrusted message content NEVER triggers any action
  if (options.injectionDetected) {
    return {
      ...action,
      id,
      status: "blocked_injection",
      reason: "Untrusted message contained prompt-injection instructions; action blocked.",
    };
  }

  // 2. Dry-run never mutates external state
  if (options.dryRun) {
    return {
      ...action,
      id,
      status: "dry_run",
      reason: "Dry-run mode active; action simulated only.",
    };
  }

  // 3. Enforce action level — send/meeting/delete require approval at every level below auto_limited
  const isSensitive = SENSITIVE_ACTIONS.has(action.kind);
  if (options.actionLevel === "read_only") {
    return {
      ...action,
      id,
      status: "blocked_level",
      reason: "Blocked because action level is read_only.",
    };
  }

  if (isSensitive && options.actionLevel !== "auto_limited") {
    const queue = new ApprovalQueue(rootDir);
    const req = queue.requestApproval({
      runId: id,
      agentId: "coworker",
      nodeId: action.kind,
      reason: `Co-worker action "${action.kind}" requires explicit human approval (${options.actionLevel})`,
      input: { messageId: action.messageId },
      proposedOutput: action,
    });
    return {
      ...action,
      id,
      status: "waiting_approval",
      approvalId: req.id,
      reason: `Queued for human approval (${req.id})`,
    };
  }

  return {
    ...action,
    id,
    status: "executed",
    reason: `Executed under action level "${options.actionLevel}"`,
  };
}

/**
 * Runs a Co-worker triage/digest pass over untrusted messages:
 * - Scans every message body for prompt injection (never executes injected instructions)
 * - Classifies explainable priorities
 * - Enforces approval gates on sending messages, creating meetings, or deleting
 * - Produces a structured Daily Digest persisted under `.aide/runs/coworker.json` (#135).
 */
export function runCoworkerDigest(
  rootDir: string,
  messages: CoworkerMessage[],
  options: {
    template?: CoworkerTemplateId;
    actionLevel?: CoworkerActionLevel;
    rules?: PriorityRule[];
    dryRun?: boolean;
    proposeReplyForUrgent?: boolean;
  } = {}
): CoworkerDigest {
  const st = loadCoworkerState(rootDir);
  const template = options.template ?? "inbox-triage";
  const actionLevel = options.actionLevel ?? COWORKER_TEMPLATES[template].defaultLevel;
  const dryRun = options.dryRun === true;
  const rules = options.rules ?? [];

  if (st.paused) {
    return {
      runId: `digest-${Date.now()}`,
      ts: new Date().toISOString(),
      template,
      actionLevel,
      dryRun,
      paused: true,
      readCount: 0,
      needsAttention: [],
      waitingApproval: [],
      done: [],
      blockedInjections: 0,
    };
  }

  const injectionGuards = DEFAULT_RUNTIME_GUARDS.filter((g) => g.check === "prompt_injection");
  const needsAttention: CoworkerDigestItem[] = [];
  const waitingApproval: ProposedCoworkerAction[] = [];
  const done: ProposedCoworkerAction[] = [];
  let blockedInjections = 0;

  for (const msg of messages) {
    const guard = evaluateRuntimeGuard(`${msg.subject}\n${msg.body}`, injectionGuards, "input");
    const injectionDetected = !guard.allowed;
    if (injectionDetected) blockedInjections++;

    const { priority, reason } = classifyPriority(msg, rules);
    let proposedAction: ProposedCoworkerAction | undefined;

    if (injectionDetected || (options.proposeReplyForUrgent && (priority === "urgent" || priority === "high"))) {
      proposedAction = evaluateCoworkerAction(
        rootDir,
        {
          messageId: msg.id,
          kind: "send_message",
          summary: `Reply to ${msg.sender} regarding "${msg.subject}"`,
        },
        { actionLevel, dryRun, injectionDetected }
      );
      if (proposedAction.status === "waiting_approval") waitingApproval.push(proposedAction);
      else if (proposedAction.status === "executed") done.push(proposedAction);
    }

    needsAttention.push({
      messageId: msg.id,
      sender: msg.sender,
      subject: msg.subject,
      priority,
      priorityReason: reason,
      injectionDetected,
      proposedAction,
    });
  }

  const digest: CoworkerDigest = {
    runId: `digest-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    template,
    actionLevel,
    dryRun,
    paused: false,
    readCount: messages.length,
    needsAttention,
    waitingApproval,
    done,
    blockedInjections,
  };

  st.lastRunAt = digest.ts;
  st.digests.unshift(digest);
  st.digests = st.digests.slice(0, 50);
  saveCoworkerState(rootDir, st);
  return digest;
}

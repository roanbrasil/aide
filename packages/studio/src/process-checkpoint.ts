import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadAideProject, resolveInProject } from "@aide-ide/core";

type RecordData = {
  revision: string;
  ownerHash?: string;
  fingerprint: string;
  nodeId: string;
  state: Record<string, unknown>;
  models: string[];
  sandbox?: boolean;
  phase: "ready" | "dispatching";
  updated: string;
};

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function fingerprint(root: string, diagram: string) {
  const entries = loadAideProject(root).manifest.agents.map((a) => a.entry);
  const files = [diagram, "aide.yaml", ...entries];
  return digest(
    JSON.stringify(
      files.map((file) => {
        const absolute = resolveInProject(root, file);
        return [file, digest(fs.readFileSync(absolute, "utf8"))];
      }),
    ),
  );
}

// One slot per project and diagram. Serialise writers across Studio processes.
// A leftover guard after an abrupt process exit fails closed.
export function processCheckpoint(
  root: string,
  input: {
    action: "read" | "write" | "clear";
    path: string;
    revision?: string | null;
    owner?: string;
    checkpoint?: Pick<
      RecordData,
      "state" | "models" | "phase" | "nodeId" | "sandbox"
    >;
    xml?: string;
  },
) {
  if (typeof input?.path !== "string" || !input.path.endsWith(".bpmn"))
    throw Error("Expected a BPMN path.");
  const absolute = resolveInProject(root, input.path);
  const base =
    process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  const dir = path.join(
    base,
    "aide",
    "process-runs",
    digest(fs.realpathSync(root)),
  );
  const file = path.join(dir, digest(absolute) + ".json");
  const read = (): RecordData | null =>
    fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  if (input.action === "read") return { checkpoint: read() };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const guard = file + ".lock";
  try {
    fs.mkdirSync(guard, { mode: 0o700 });
  } catch {
    throw Error(
      "Checkpoint locked. Check other Studio sessions before recovery.",
    );
  }
  try {
    const previous = read();
    if ((previous?.revision ?? null) !== input.revision)
      throw Error("Checkpoint changed. Reopen the test panel.");
    if (input.action === "clear") {
      if (previous) fs.unlinkSync(file);
      return { checkpoint: null };
    }
    if (
      previous?.phase === "dispatching" &&
      (!input.owner || digest(input.owner) !== previous.ownerHash)
    )
      throw Error(
        "Previous task outcome unknown. Reconcile before discarding this checkpoint.",
      );
    const c = input.checkpoint;
    if (
      input.action !== "write" ||
      !c ||
      typeof c.nodeId !== "string" ||
      !c.nodeId ||
      !["ready", "dispatching"].includes(c.phase) ||
      (c.sandbox !== undefined && typeof c.sandbox !== "boolean") ||
      (previous && !!previous.sandbox !== !!c.sandbox) ||
      !Array.isArray(c.models) ||
      c.models.length > 4 ||
      !c.models.every((m) => typeof m === "string") ||
      !c.state ||
      typeof c.state !== "object" ||
      Array.isArray(c.state)
    )
      throw Error("Invalid checkpoint.");
    if (
      typeof input.xml !== "string" ||
      input.xml !== fs.readFileSync(absolute, "utf8")
    )
      throw Error("Save or reopen the diagram before checkpointing.");
    const signature = fingerprint(root, input.path);
    if (previous && signature !== previous.fingerprint)
      throw Error(
        "Diagram, manifest or agent code changed. Restore the saved versions to resume.",
      );
    const owner = c.phase === "dispatching" ? randomUUID() : undefined;
    const checkpoint: RecordData = {
      ownerHash: owner ? digest(owner) : undefined,
      revision: randomUUID(),
      fingerprint: signature,
      nodeId: c.nodeId,
      phase: c.phase,
      state: c.state,
      models: c.models,
      sandbox: !!c.sandbox,
      updated: new Date().toISOString(),
    };
    const text = JSON.stringify(checkpoint);
    if (Buffer.byteLength(text) > 2_000_000)
      throw Error("Checkpoint exceeds 2 MB.");
    const temp = path.join(guard, "pending");
    fs.writeFileSync(temp, text, { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temp, file);
    return { checkpoint, owner };
  } finally {
    fs.rmSync(guard, { recursive: true, force: true });
  }
}

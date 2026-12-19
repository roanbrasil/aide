import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const limit = 512 * 1024;
function text(value: string) {
  if (Buffer.byteLength(value) > limit || /[\0\uFFFD]/.test(value)) {
    throw new Error("Use an external editor for binary, non-UTF-8 or large conflicts.");
  }
  return value;
}

export async function conflictFile(cwd: string, file: string, request: Record<string, unknown>,
  git: (...args: string[]) => Promise<string>) {
  const root = await realpath(cwd);
  const target = path.resolve(root, file);
  const inspect = async () => {
    if (!target.startsWith(root + path.sep) || await realpath(target) !== target) {
      throw new Error("Refusing a link or a path outside the project.");
    }
    const stat = await lstat(target);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error("Expected a small regular file.");
    const content = text(await readFile(target, "utf8"));
    return { content, mode: stat.mode & 0o777, version: createHash("sha256").update(content).digest("hex") };
  };
  const stages = (await git("ls-files", "-u", "-z", "--", file)).split("\0").filter(Boolean);
  const side = async (stage: number) => {
    const record = stages.find(line => line.split("\t")[0].endsWith(" " + stage));
    if (!record && stage === 1) return null;
    if (!record || !/^100(644|755) /.test(record)) throw new Error("Both sides must be regular files.");
    return text(await git("cat-file", "blob", record.split(" ")[1]));
  };
  const original = await inspect();
  const [base, ours, theirs] = await Promise.all([side(1), side(2), side(3)]);
  if (request.action === "conflict") return { base, ours, theirs, version: original.version, result: original.content };
  if (typeof request.result !== "string" || request.version !== original.version) {
    throw new Error("Conflict changed on disk. Reopen it before saving.");
  }
  const result = text(request.result);
  if (/^(?:<{7}|>{7}|={7}|\|{7})(?:\s|$)/m.test(result)) throw new Error("Remove all conflict markers first.");
  const temp = path.join(path.dirname(target), ".aide-merge-" + randomUUID());
  await writeFile(temp, result, { mode: original.mode, flag: "wx" });
  try {
    if ((await inspect()).version !== original.version) throw new Error("File changed while saving.");
    await rename(temp, target);
  } finally { await unlink(temp).catch(() => {}); }
  await git("add", "--", file);
  return { ok: true };
}

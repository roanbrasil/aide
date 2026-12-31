import { existsSync } from "node:fs";
import { conflictFile } from "./git-conflict.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import path from "node:path";
import { assertEndpointAllowed, loadAideProject } from "@aide-ide/core";

const run = promisify(execFile);
const busy = new Set<string>();

export async function gitPanel(cwd: string, request: Record<string, unknown>) {
  const git = async (...args: string[]) => {
    try {
      return (await run("git", ["--no-pager", "--literal-pathspecs", "-c", "color.ui=false",
        "-c", "http.followRedirects=false", "-c", "protocol.ext.allow=never", ...args], {
        cwd, timeout: 45000, maxBuffer: 2 * 1024 * 1024, windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
      })).stdout;
    } catch (e) {
      const err = e as Error & { stderr?: string };
      const detail = err.stderr?.replace(/https?:\/\/\S+/gi, "[remote]").slice(0, 600);
      throw new Error(detail || "Git operation failed. Check Git, credentials, time and output limits.");
    }
  };
  const { action, file, branch, message } = request;
  if (busy.has(cwd)) throw new Error("Git operation in progress");
  busy.add(cwd);
  try {
    const prefix = (await git("rev-parse", "--show-prefix")).replace(/\n$/, "");
    const raw = await git("status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all");
    const entries = raw.split("\0").filter(Boolean).map(line => ({
      conflict: /^(DD|AU|UD|UA|DU|AA|UU) /.test(line), index: line[0], work: line[1], path: line.slice(3),
    }));
    const files = entries.filter(f => f.path.startsWith(prefix)).map(f => ({ ...f, path: f.path.slice(prefix.length) }));
    const outside = entries.some(f => !f.path.startsWith(prefix) && f.index !== " " && f.index !== "?");
    const current = (await git("branch", "--show-current")).trim();
    const refs = (await git("for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads")).trim().split("\n").filter(Boolean);
    const tracking = (await git("for-each-ref", "--format=%(refname:lstrip=3)", "refs/remotes/origin"))
      .split("\n").filter(name => name && name !== "HEAD" && !refs.includes(name));
    const head = (await git("rev-parse", "--verify", "HEAD").catch(() => "")).trim();
    const remote = (await git("remote")).split("\n").includes("origin");
    const origin = remote ? await git("remote", "get-url", "--all", "origin") : "";
    const push = remote ? await git("remote", "get-url", "--push", "--all", "origin") : "";
    const staged = await git("ls-files", "--stage", "-z");
    const gitDir = (await git("rev-parse", "--absolute-git-dir")).trimEnd();
    const rebasing = existsSync(path.join(gitDir, "rebase-merge")) || existsSync(path.join(gitDir, "rebase-apply", "rebasing"));
    const stash = (await git("rev-parse", "--verify", "refs/stash").catch(() => "")).trim();
    const refState = await git("for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes");
    const revision = createHash("sha256").update(JSON.stringify([head,current,raw,staged,origin,push,refs,tracking,refState,stash,rebasing])).digest("hex");
    const target = (value: string) => value.trim().replace(/(https?:\/\/|ssh:\/\/)[^/\s]*@/gi, "$1").split(/[?#]/)[0];
    if (action === "status") {
      const history = head ? (await git("log", "-40", "--no-color", "--format=%h%x00%an%x00%ar%x00%s", "--", "."))
        .trimEnd().split("\n").map(line => line.split("\0")) : [];
      const graph = head ? (await git("log", "--branches", "--remotes", "HEAD", "--graph", "--decorate=short",
        "--no-color", "-40", "--format=%x00%H%x00%h%x00%d%x00%an%x00%ar%x00%s", "--", "."))
        .trimEnd().split("\n").map(line => line.split("\0")) : [];
      return { graph, rebasing, stash, current, refs, tracking, files, outside, revision, history, remote, nested: !!prefix, head,
        origin: target(origin), push: target(push) };
    }
    if (action === "fileHistory") {
      if (typeof file !== "string" || !file || file.includes("\uFFFD")) throw new Error("Choose a file");
      const out = head
        ? (await git("log", "-25", "--no-color", "--format=%h%x00%an%x00%ar%x00%s", "--", file))
            .trimEnd()
            .split("\n")
            .filter(Boolean)
            .map((line) => line.split("\0"))
        : [];
      return { file, history: out };
    }
    if (action === "showAtRef") {
      if (typeof file !== "string" || !file || file.includes("\uFFFD") || path.isAbsolute(file) || file.split(/[/\\]/).includes("..")) {
        throw new Error("Choose a project-relative file");
      }
      const ref = typeof request.ref === "string" ? request.ref.trim() : "HEAD";
      if (!ref || ref.startsWith("-") || ref.includes("..") || ref.includes("@{") || !/^[A-Za-z0-9._/~^-]+$/.test(ref)) {
        throw new Error("Invalid Git ref");
      }
      const normalized = file.replace(/\\/g, "/").replace(/^\.\//, "");
      const repoPath = prefix ? `${prefix}${normalized}` : normalized;
      const content = await git("show", `${ref}:${repoPath}`);
      return { file: normalized, ref, content };
    }
    if (request.revision !== revision) throw new Error("Repository changed. Refresh Git before continuing.");
    const entry = files.find(f => f.path === file);
    if (action === "restore") {
      if (!entry || typeof file !== "string" || !file || file.includes("\uFFFD")) throw new Error("Choose a changed file");
      if (entry.index === "?") throw new Error("Untracked file cannot be restored; delete it instead.");
      await git("checkout", "--", file);
      return { ok: true };
    }
    if (action === "conflict" || action === "resolve") {
      if (!entry?.conflict || typeof file !== "string" || file.includes("\uFFFD")) throw new Error("Choose a conflicted file");
      return conflictFile(cwd, file, request, git);
    }
    if (entry?.conflict && action !== "diff") throw new Error("Resolve the conflict before staging.");
    if (action === "rebase" || action === "continue") {
      if (prefix || !head || entries.some(e => e.conflict)) throw new Error("Resolve conflicts at the repository root first.");
      if (action === "continue") {
        if (!rebasing) throw new Error("No rebase in progress.");
        await git("-c", "core.editor=true", "rebase", "--continue");
      } else {
        if (!current || raw || rebasing || typeof branch !== "string" || !refs.includes(branch) || branch === current) {
          throw new Error("Choose another local branch and start with a clean worktree.");
        }
        const base = "refs/heads/" + branch;
        const range = base + "..HEAD";
        const [all, local, merges] = await Promise.all([
          git("rev-list", "--count", range), git("rev-list", "--count", range, "--not", "--remotes"),
          git("rev-list", "--count", "--merges", range),
        ]);
        if (all !== local || merges.trim() !== "0") throw new Error("Rebase only linear commits absent from remote-tracking branches.");
        const backup = "aide/backup-" + head.slice(0, 12);
        const existing = (await git("rev-parse", "--verify", "refs/heads/" + backup).catch(() => "")).trim();
        if (!existing) await git("branch", backup, head);
        else if (existing !== head) throw new Error("Backup branch already points to a different commit.");
        await git("rebase", "--no-autostash", "--no-update-refs", base);
      }
      return { ok: true };
    }
    if (action === "stash" || action === "apply" || action === "merge" || action === "pick") {
      if (prefix || !current || !head || entries.some(e => e.conflict)) throw new Error("Open a local branch without conflicts at the repository root.");
      if (action === "stash") {
        if (!entries.some(e => e.index !== "?")) throw new Error("No tracked changes to stash.");
        await git("stash", "push", "-m", "AIDE " + current);
      } else {
        if (raw) throw new Error("Start with a clean worktree.");
        if (action === "apply") {
          if (!stash || stash !== request.stash) throw new Error("Refresh the stash list.");
          await git("stash", "apply", stash);
        } else if (action === "merge") {
          if (typeof branch !== "string" || !refs.includes(branch) || branch === current) throw new Error("Choose another local branch.");
          await git("merge", "--no-edit", "--no-autostash", "refs/heads/" + branch);
        } else {
          const oid = request.oid;
          if (typeof oid !== "string" || !/^[a-f0-9]{40,64}$/.test(oid) ||
              !(await git("log", "--branches", "--remotes", "-40", "--format=%H")).split("\n").includes(oid)) {
            throw new Error("Choose a recent commit.");
          }
          await git("cherry-pick", oid);
        }
      }
      return { ok: true };
    }
    if (action === "diff" || action === "stage" || action === "unstage") {
      if (!entry || typeof file !== "string" || !file || file.includes("\uFFFD")) throw new Error("Choose a changed file");
      if (action === "diff") {
        if (entry.index === "?") return { diff: "New file. Stage it to review its contents before committing." };
        return { diff: await git("diff", "--no-ext-diff", "--no-textconv", "--no-renames",
          ...(request.staged === true ? ["--cached"] : []), "--", file) };
      }
      if (action === "stage") await git("add", "--", file);
      else if (head) await git("restore", "--staged", "--", file);
      else await git("rm", "--cached", "--", file);
    } else if (action === "commit") {
      if (rebasing) throw new Error("Use Continue rebase after resolving conflicts.");
      if (entries.some(e => e.conflict)) throw new Error("Resolve all conflicts before committing.");
      if (outside || !files.some(f => ![" ", "?"].includes(f.index))) throw new Error("Review staged files in the repository root");
      if (typeof message !== "string" || !message.trim() || message.length > 4000) throw new Error("Enter a commit message");
      await git("commit", "-m", message.trim());
    } else if (action === "create" || action === "switch") {
      if (prefix || typeof branch !== "string" || !branch || branch.startsWith("-") || branch.includes("@{"))
        throw new Error("Choose a branch at the repository root");
      await git("check-ref-format", "refs/heads/" + branch);
      if (action === "create") await git("switch", "-c", branch);
      else {
        if (raw) throw new Error("Switch requires a clean worktree");
        if (tracking.includes(branch)) await git("switch", "--track", "-c", branch, "refs/remotes/origin/" + branch);
        else if (!refs.includes(branch)) throw new Error("Unknown branch");
        else await git("switch", "--no-guess", branch);
      }
    } else if (action === "fetch" || action === "pull" || action === "push") {
      if (!remote || prefix || !current) throw new Error("Open a branch at the repository root with an origin remote");
      const url = (action === "push" ? push : origin).trim();
      if (!url || /[\r\n?#]/.test(url)) throw new Error("Expected a single origin URL without query parameters");
      const project = loadAideProject(cwd);
      if (/^https?:\/\//i.test(url)) {
        if (new URL(url).password || new URL(url).username) throw new Error("Use a Git credential helper");
        assertEndpointAllowed(project, url);
      } else if (project.manifest.network?.mode !== "open" ||
        !(path.isAbsolute(url) || /^ssh:\/\/(?:git@)?[\w.-]+(?::\d+)?\//.test(url) || /^git@[\w.-]+:/.test(url))) {
        throw new Error("Use an allowed HTTPS origin. SSH and local paths require open network mode.");
      }
      const ref = "refs/heads/" + current;
      if (action === "fetch") await git("fetch", "--no-recurse-submodules", "origin");
      if (action === "pull") {
        if (raw) throw new Error("Commit or move local changes before pulling");
        await git("pull", "--ff-only", "--no-rebase", "--no-recurse-submodules", "origin", ref);
      }
      if (action === "push") await git("push", "--no-follow-tags", "--set-upstream", "origin", ref + ":" + ref);
    } else throw new Error("Unknown Git action");
    return { ok: true };
  } finally { busy.delete(cwd); }
}

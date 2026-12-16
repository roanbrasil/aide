// Real Git repository insights (Features 76–80). All data comes from the local `git` CLI.
import { spawnSync } from "node:child_process";
import path from "node:path";

function git(repoDir: string, args: string[]): string {
  const res = spawnSync("git", args, { cwd: path.resolve(repoDir), encoding: "utf8", timeout: 10_000, maxBuffer: 32 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(res.stderr || "").trim()}`);
  return res.stdout ?? "";
}

// --- 76. File Churn Hotspots ---
export interface ChurnHotspot {
  file: string;
  commits: number;
  linesAdded: number;
  linesDeleted: number;
  churn: number;
}

export function computeGitHotspots(repoDir: string, opts: { maxCommits?: number; top?: number } = {}): ChurnHotspot[] {
  const out = git(repoDir, ["log", `--max-count=${opts.maxCommits ?? 300}`, "--numstat", "--pretty=tformat:__C__"]);
  const map = new Map<string, ChurnHotspot>();
  for (const line of out.split(/\r?\n/)) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    const added = m[1] === "-" ? 0 : Number(m[1]);
    const deleted = m[2] === "-" ? 0 : Number(m[2]);
    const file = m[3];
    const cur = map.get(file) ?? { file, commits: 0, linesAdded: 0, linesDeleted: 0, churn: 0 };
    cur.commits += 1;
    cur.linesAdded += added;
    cur.linesDeleted += deleted;
    cur.churn = cur.linesAdded + cur.linesDeleted;
    map.set(file, cur);
  }
  return [...map.values()]
    .sort((a, b) => b.commits - a.commits || b.churn - a.churn || a.file.localeCompare(b.file))
    .slice(0, opts.top ?? 10);
}

// --- 77. Contributor Statistics ---
export interface ContributorStat {
  author: string;
  commits: number;
}

export function computeContributorStats(repoDir: string, maxCommits = 1000): ContributorStat[] {
  const out = git(repoDir, ["log", `--max-count=${maxCommits}`, "--format=%an"]);
  const map = new Map<string, number>();
  for (const name of out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    map.set(name, (map.get(name) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([author, commits]) => ({ author, commits }))
    .sort((a, b) => b.commits - a.commits || a.author.localeCompare(b.author));
}

// --- 78. Stale Branch Detector ---
export interface BranchAge {
  branch: string;
  lastCommitIso: string;
  ageDays: number;
  stale: boolean;
}

export function listStaleBranches(repoDir: string, staleAfterDays = 30, now: Date = new Date()): BranchAge[] {
  const out = git(repoDir, ["for-each-ref", "--format=%(refname:short)\t%(committerdate:iso-strict)", "refs/heads"]);
  return out
    .split(/\r?\n/)
    .filter((l) => l.includes("\t"))
    .map((l) => {
      const [branch, iso] = l.split("\t");
      const ageDays = Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000);
      return { branch, lastCommitIso: iso, ageDays, stale: ageDays >= staleAfterDays };
    })
    .sort((a, b) => b.ageDays - a.ageDays);
}

// --- 79. Conventional Commit Linter ---
const CC_TYPES = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];

export interface CommitLintResult {
  valid: boolean;
  type?: string;
  scope?: string;
  breaking: boolean;
  subject?: string;
  errors: string[];
}

export function lintConventionalCommit(message: string): CommitLintResult {
  const header = message.split(/\r?\n/)[0] ?? "";
  const errors: string[] = [];
  const m = header.match(/^([a-z]+)(?:\(([^)]+)\))?(!)?:\s(.+)$/);
  if (!m) {
    return { valid: false, breaking: false, errors: ['Header must match "type(scope)?: subject"'] };
  }
  const [, type, scope, bang, subject] = m;
  if (!CC_TYPES.includes(type)) errors.push(`Unknown type "${type}" (allowed: ${CC_TYPES.join(", ")})`);
  if (header.length > 100) errors.push(`Header is ${header.length} chars (> 100)`);
  if (/\.$/.test(subject)) errors.push("Subject must not end with a period");
  const breaking = Boolean(bang) || /\nBREAKING CHANGE:/.test(message);
  return { valid: errors.length === 0, type, scope, breaking, subject, errors };
}

// --- 80. Semantic Version Bump Recommender (advisory only — never edits package.json) ---
export interface SemverRecommendation {
  currentVersion: string;
  recommendedBump: "major" | "minor" | "patch" | "none";
  nextVersion: string;
  counts: { breaking: number; feat: number; fix: number; other: number };
}

export function recommendSemverBump(currentVersion: string, commitMessages: string[]): SemverRecommendation {
  const counts = { breaking: 0, feat: 0, fix: 0, other: 0 };
  for (const msg of commitMessages) {
    const r = lintConventionalCommit(msg);
    if (r.breaking) counts.breaking += 1;
    else if (r.type === "feat") counts.feat += 1;
    else if (r.type === "fix" || r.type === "perf") counts.fix += 1;
    else counts.other += 1;
  }
  const [maj, min, pat] = currentVersion.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  let recommendedBump: SemverRecommendation["recommendedBump"] = "none";
  let next = `${maj}.${min}.${pat}`;
  if (counts.breaking > 0) {
    recommendedBump = "major";
    next = maj === 0 ? `0.${min + 1}.0` : `${maj + 1}.0.0`;
  } else if (counts.feat > 0) {
    recommendedBump = "minor";
    next = `${maj}.${min + 1}.0`;
  } else if (counts.fix > 0) {
    recommendedBump = "patch";
    next = `${maj}.${min}.${pat + 1}`;
  }
  return { currentVersion, recommendedBump, nextVersion: next, counts };
}

export function recommendSemverFromGit(repoDir: string, currentVersion: string, sinceRef?: string): SemverRecommendation {
  const range = sinceRef ? `${sinceRef}..HEAD` : "HEAD";
  const out = git(repoDir, ["log", range, "--max-count=500", "--format=%B%x1e"]);
  const messages = out.split("\x1e").map((s) => s.trim()).filter(Boolean);
  return recommendSemverBump(currentVersion, messages);
}

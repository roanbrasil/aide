import { spawnSync } from "node:child_process";
import path from "node:path";

export interface ReleaseNotesResult {
  since?: string;
  commitCount: number;
  sections: Record<string, string[]>;
  markdown: string;
}

/**
 * Generates grouped Markdown changelog / PR release notes from real `git log` commits.
 */
export function generateGitReleaseNotes(
  repoDir: string,
  opts: { since?: string; maxCount?: number } = {}
): ReleaseNotesResult {
  const abs = path.resolve(repoDir);
  const range = opts.since ? `${opts.since}..HEAD` : "HEAD";
  const args = ["log", range, `--max-count=${opts.maxCount ?? 50}`, "--pretty=format:%h %s"];
  const res = spawnSync("git", args, { cwd: abs, encoding: "utf8", timeout: 5000 });
  if (res.status !== 0) {
    throw new Error(`git log failed: ${(res.stderr || res.stdout || "not a git repository").trim()}`);
  }

  const lines = (res.stdout || "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  const sections: Record<string, string[]> = {
    Features: [],
    Fixes: [],
    Documentation: [],
    Other: [],
  };

  for (const line of lines) {
    const space = line.indexOf(" ");
    const sha = space > 0 ? line.slice(0, space) : "";
    const msg = space > 0 ? line.slice(space + 1) : line;
    const bullet = `- ${msg} (\`${sha}\`)`;
    if (/^feat(?:\([^)]+\))?:/i.test(msg)) sections.Features.push(bullet);
    else if (/^fix(?:\([^)]+\))?:/i.test(msg)) sections.Fixes.push(bullet);
    else if (/^docs(?:\([^)]+\))?:/i.test(msg)) sections.Documentation.push(bullet);
    else sections.Other.push(bullet);
  }

  const mdLines: string[] = [`# Release Notes${opts.since ? ` (since \`${opts.since}\`)` : ""}`, ""];
  for (const [heading, items] of Object.entries(sections)) {
    if (items.length === 0) continue;
    mdLines.push(`## ${heading}`, ...items, "");
  }

  return {
    since: opts.since,
    commitCount: lines.length,
    sections,
    markdown: mdLines.join("\n").trim() + "\n",
  };
}

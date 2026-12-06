import fs from "node:fs";
import path from "node:path";

const IGNORED = new Set(["node_modules", ".git", "__pycache__", ".aide", "dist", ".venv", "target"]);

export interface FileNode {
  name: string;
  path: string;
  type: "file" | "dir";
  children?: FileNode[];
}

/** Resolves a project-relative path, refusing anything (including symlinks) that leaves the project. */
export function resolveInProject(rootDir: string, relPath: string): string {
  const root = fs.realpathSync(rootDir);
  const target = path.resolve(root, relPath);
  let existing = target;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  for (const candidate of [target, fs.realpathSync(existing)]) {
    const rel = path.relative(root, candidate);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error("Path traversal blocked");
    }
  }
  return target;
}

export function listProjectTree(rootDir: string, relDir = "", depth = 0): FileNode[] {
  const dir = path.join(rootDir, relDir);
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => !IGNORED.has(e.name) && (e.isDirectory() || e.isFile()))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .map((e) => {
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      return e.isDirectory()
        ? { name: e.name, path: rel, type: "dir" as const, children: depth < 6 ? listProjectTree(rootDir, rel, depth + 1) : [] }
        : { name: e.name, path: rel, type: "file" as const };
    });
}

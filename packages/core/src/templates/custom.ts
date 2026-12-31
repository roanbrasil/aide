import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// Custom Project Templates Registry (#50)
// ---------------------------------------------------------------------------

export interface CustomProjectTemplate {
  id: string;
  name: string;
  description: string;
  files: Record<string, string>;
  createdAt: string;
}

function templatesDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "templates");
}

export function saveCustomTemplate(rootDir: string, tpl: Omit<CustomProjectTemplate, "createdAt">): CustomProjectTemplate {
  const id = tpl.id.trim().replace(/[^a-zA-Z0-9._-]/g, "-");
  if (!id) throw new Error("Template id is required");
  for (const rel of Object.keys(tpl.files)) {
    if (path.isAbsolute(rel) || rel.includes("..")) {
      throw new Error(`Unsafe template file path: "${rel}"`);
    }
  }
  const full: CustomProjectTemplate = {
    ...tpl,
    id,
    createdAt: new Date().toISOString(),
  };
  const dir = templatesDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(full, null, 2), "utf8");
  return full;
}

export function listCustomTemplates(rootDir: string): CustomProjectTemplate[] {
  const dir = templatesDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as CustomProjectTemplate)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function instantiateCustomTemplate(
  rootDir: string,
  templateId: string,
  targetDir: string,
  vars: Record<string, string> = {}
): { targetDir: string; filesWritten: string[]; filesSkipped: string[] } {
  const file = path.join(templatesDir(rootDir), `${templateId.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`);
  if (!fs.existsSync(file)) throw new Error(`Custom template "${templateId}" not found`);
  const tpl = JSON.parse(fs.readFileSync(file, "utf8")) as CustomProjectTemplate;
  const outRoot = path.resolve(targetDir);
  const filesWritten: string[] = [];
  const filesSkipped: string[] = [];

  for (const [rel, rawContent] of Object.entries(tpl.files)) {
    if (path.isAbsolute(rel) || rel.includes("..")) {
      throw new Error(`Unsafe template file path: "${rel}"`);
    }
    const dest = path.join(outRoot, rel);
    if (fs.existsSync(dest)) {
      filesSkipped.push(rel);
      continue;
    }
    let rendered = rawContent;
    for (const [k, v] of Object.entries(vars)) {
      rendered = rendered.split(`{{${k}}}`).join(v);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, rendered, "utf8");
    filesWritten.push(rel);
  }
  return { targetDir: outRoot, filesWritten, filesSkipped };
}

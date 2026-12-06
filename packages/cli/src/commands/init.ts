import { createProject } from "@aide-ide/core";

export function initAideProject(targetDir: string, projectName?: string, template?: string): void {
  createProject(targetDir, { name: projectName, template });
}

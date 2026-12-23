import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------
// Python, Rust & TypeScript Language Server Probe (#46)
// ---------------------------------------------------------------------------

export interface LanguageServerDescriptor {
  id: string;
  language: "python" | "rust" | "typescript";
  binary: string;
  args: string[];
  installed: boolean;
  version?: string;
}

const LSP_CANDIDATES: Array<{
  id: string;
  language: LanguageServerDescriptor["language"];
  binary: string;
  args: string[];
  versionArgs: string[];
}> = [
  { id: "pyright", language: "python", binary: "pyright-langserver", args: ["--stdio"], versionArgs: ["--version"] },
  { id: "pylsp", language: "python", binary: "pylsp", args: [], versionArgs: ["--version"] },
  { id: "ruff", language: "python", binary: "ruff", args: ["server"], versionArgs: ["--version"] },
  { id: "rust-analyzer", language: "rust", binary: "rust-analyzer", args: [], versionArgs: ["--version"] },
  { id: "typescript-ls", language: "typescript", binary: "typescript-language-server", args: ["--stdio"], versionArgs: ["--version"] },
];

/**
 * Probes real installed LSP binaries on the host machine and returns stdio launch specs (#46).
 */
export function probeLanguageServers(): LanguageServerDescriptor[] {
  return LSP_CANDIDATES.map((cand) => {
    const res = spawnSync(cand.binary, cand.versionArgs, { encoding: "utf8", timeout: 2500 });
    if (res.status === 0) {
      return {
        id: cand.id,
        language: cand.language,
        binary: cand.binary,
        args: cand.args,
        installed: true,
        version: (res.stdout || res.stderr).trim().split("\n")[0],
      };
    }
    return {
      id: cand.id,
      language: cand.language,
      binary: cand.binary,
      args: cand.args,
      installed: false,
    };
  });
}

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

// ---------------------------------------------------------------------------
// 1. Real Integrated Terminal Runner with Trust Prompt & Safety Denylist (#66)
// ---------------------------------------------------------------------------

export interface TerminalExecInput {
  command: string;
  trusted: boolean;
  timeoutMs?: number;
}

export interface TerminalExecResult {
  ok: boolean;
  blocked?: boolean;
  reason?: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

const DESTRUCTIVE_PATTERNS = [
  /\brm\s+-[a-z]*r[a-z]*f\s+\/(?:\s|$)/i,
  /\bmkfs\./i,
  /\bdd\s+if=/i,
  /:\(\)\s*\{\s*:\|:\s*&\s*\};:/,
  /\bshutdown\b|\breboot\b/i,
];

/**
 * Executes a real shell command inside `projectDir` only when `trusted === true`
 * and the command does not match destructive system patterns.
 */
export function execProjectTerminalCommand(
  projectDir: string,
  input: TerminalExecInput
): TerminalExecResult {
  const start = Date.now();
  const cmd = input.command.trim();
  if (!input.trusted) {
    return {
      ok: false,
      blocked: true,
      reason: "Workspace terminal requires explicit user trust confirmation before executing commands.",
      exitCode: 126,
      stdout: "",
      stderr: "",
      durationMs: Date.now() - start,
    };
  }
  if (!cmd) {
    return { ok: false, blocked: true, reason: "Empty command", exitCode: 2, stdout: "", stderr: "", durationMs: 0 };
  }
  for (const re of DESTRUCTIVE_PATTERNS) {
    if (re.test(cmd)) {
      return {
        ok: false,
        blocked: true,
        reason: "Command blocked by AIDE terminal safety denylist.",
        exitCode: 126,
        stdout: "",
        stderr: "",
        durationMs: Date.now() - start,
      };
    }
  }

  const shell = process.platform === "win32" ? "cmd" : "/bin/sh";
  const args = process.platform === "win32" ? ["/c", cmd] : ["-c", cmd];
  const res = spawnSync(shell, args, {
    cwd: path.resolve(projectDir),
    encoding: "utf8",
    timeout: Math.min(Math.max(input.timeoutMs ?? 15_000, 1000), 60_000),
  });

  const exitCode = res.status ?? 1;
  return {
    ok: exitCode === 0,
    exitCode,
    stdout: String(res.stdout ?? "").slice(0, 64_000),
    stderr: String(res.stderr ?? "").slice(0, 64_000),
    durationMs: Date.now() - start,
  };
}

// ---------------------------------------------------------------------------
// 2. Visual Rules, Skills & Hooks Editor Backend (#127)
// ---------------------------------------------------------------------------

export interface AgentContextFile {
  relPath: string;
  kind: "rule" | "skill" | "agents_md" | "hooks";
  content: string;
}

const ALLOWED_CONTEXT_RE = /^(AGENTS\.md|SKILL\.md|\.aide\/rules\/[a-zA-Z0-9._-]+\.md|\.aide\/skills\/[a-zA-Z0-9._-]+\/SKILL\.md|\.aide\/hooks\.json)$/;

export function listAgentContextFiles(projectDir: string): AgentContextFile[] {
  const root = path.resolve(projectDir);
  const out: AgentContextFile[] = [];

  const checkFile = (rel: string, kind: AgentContextFile["kind"]) => {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      out.push({ relPath: rel, kind, content: fs.readFileSync(abs, "utf8") });
    }
  };

  checkFile("AGENTS.md", "agents_md");
  checkFile("SKILL.md", "skill");
  checkFile(".aide/hooks.json", "hooks");

  const rulesDir = path.join(root, ".aide", "rules");
  if (fs.existsSync(rulesDir)) {
    for (const f of fs.readdirSync(rulesDir).filter((x) => x.endsWith(".md")).sort()) {
      checkFile(`.aide/rules/${f}`, "rule");
    }
  }
  return out;
}

export function saveAgentContextFile(
  projectDir: string,
  relPath: string,
  content: string
): AgentContextFile {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!ALLOWED_CONTEXT_RE.test(norm) || norm.includes("..")) {
    throw new Error(`Unsupported or unsafe agent-context path: "${relPath}"`);
  }
  const abs = path.join(path.resolve(projectDir), norm);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  const kind: AgentContextFile["kind"] = norm.startsWith(".aide/rules/")
    ? "rule"
    : norm.endsWith("SKILL.md")
    ? "skill"
    : norm === "AGENTS.md"
    ? "agents_md"
    : "hooks";
  return { relPath: norm, kind, content };
}

// ---------------------------------------------------------------------------
// 3. Deterministic Canvas Undo / Redo History Stack (#73)
// ---------------------------------------------------------------------------

export class CanvasHistoryStack<T> {
  private past: string[] = [];
  private present: string;
  private future: string[] = [];
  private readonly maxDepth: number;

  constructor(initialState: T, maxDepth = 50) {
    this.present = JSON.stringify(initialState);
    this.maxDepth = Math.max(2, maxDepth);
  }

  current(): T {
    return JSON.parse(this.present) as T;
  }

  push(nextState: T): void {
    const serialized = JSON.stringify(nextState);
    if (serialized === this.present) return;
    this.past.push(this.present);
    if (this.past.length > this.maxDepth) this.past.shift();
    this.present = serialized;
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): T {
    if (!this.canUndo()) return this.current();
    this.future.push(this.present);
    this.present = this.past.pop()!;
    return this.current();
  }

  redo(): T {
    if (!this.canRedo()) return this.current();
    this.past.push(this.present);
    this.present = this.future.pop()!;
    return this.current();
  }
}

// ---------------------------------------------------------------------------
// 4. Multi-Language Studio UI i18n Catalog: EN, PT-BR, ES, FR (#70)
// ---------------------------------------------------------------------------

export type AideLocale = "en" | "pt-BR" | "es" | "fr";

export const I18N_CATALOG: Record<AideLocale, Record<string, string>> = {
  en: {
    "nav.home": "Home",
    "nav.build": "Build",
    "nav.mission": "Mission 3D",
    "nav.arena": "Arena Lab",
    "nav.board": "Board",
    "nav.aistudio": "AI Studio",
    "nav.plugins": "Plugins",
    "nav.evals": "Evals",
    "nav.guard": "Guard",
    "nav.ship": "Ship",
    "btn.terminal": "Terminal",
    "btn.rules": "Rules",
    "btn.prefs": "Prefs",
    "prefs.title": "Studio Preferences & i18n",
    "prefs.language": "Interface Language",
    "prefs.fontSize": "Editor Font Size",
    "prefs.zeroEgress": "Zero-Egress Local-Only Mode",
  },
  "pt-BR": {
    "nav.home": "Início",
    "nav.build": "Construir",
    "nav.mission": "Missões 3D",
    "nav.arena": "Arena Lab",
    "nav.board": "Quadro",
    "nav.aistudio": "AI Studio",
    "nav.plugins": "Plugins",
    "nav.evals": "Avaliações",
    "nav.guard": "Segurança",
    "nav.ship": "Publicar",
    "btn.terminal": "Terminal",
    "btn.rules": "Regras",
    "btn.prefs": "Preferências",
    "prefs.title": "Preferências do Studio & Idioma",
    "prefs.language": "Idioma da Interface",
    "prefs.fontSize": "Tamanho da Fonte",
    "prefs.zeroEgress": "Modo Local Zero-Egress",
  },
  es: {
    "nav.home": "Inicio",
    "nav.build": "Construir",
    "nav.mission": "Misiones 3D",
    "nav.arena": "Arena Lab",
    "nav.board": "Tablero",
    "nav.aistudio": "AI Studio",
    "nav.plugins": "Plugins",
    "nav.evals": "Evaluaciones",
    "nav.guard": "Seguridad",
    "nav.ship": "Publicar",
    "btn.terminal": "Terminal",
    "btn.rules": "Reglas",
    "btn.prefs": "Ajustes",
    "prefs.title": "Preferencias del Studio e Idioma",
    "prefs.language": "Idioma de la Interfaz",
    "prefs.fontSize": "Tamaño de Fuente",
    "prefs.zeroEgress": "Modo Local Sin Egreso",
  },
  fr: {
    "nav.home": "Accueil",
    "nav.build": "Construire",
    "nav.mission": "Missions 3D",
    "nav.arena": "Arena Lab",
    "nav.board": "Tableau",
    "nav.aistudio": "AI Studio",
    "nav.plugins": "Plugins",
    "nav.evals": "Évaluations",
    "nav.guard": "Sécurité",
    "nav.ship": "Déployer",
    "btn.terminal": "Terminal",
    "btn.rules": "Règles",
    "btn.prefs": "Préférences",
    "prefs.title": "Préférences Studio & Langue",
    "prefs.language": "Langue de l'Interface",
    "prefs.fontSize": "Taille de Police",
    "prefs.zeroEgress": "Mode Local Zéro-Sortie",
  },
};

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function translateUi(locale: string, key: string): string {
  const loc = (locale in I18N_CATALOG ? locale : "en") as AideLocale;
  return I18N_CATALOG[loc][key] ?? I18N_CATALOG.en[key] ?? key;
}

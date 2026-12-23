import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  execProjectTerminalCommand,
  listAgentContextFiles,
  saveAgentContextFile,
  CanvasHistoryStack,
  translateUi,
  I18N_CATALOG,
} from "../dist/index.js";

test("v1.0.0 Wave 1 (#66/#69/#70/#73/#127): Integrated Terminal, Rules Editor, Canvas Undo/Redo & i18n", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-v100-w1-"));
  try {
    // 1. Integrated Terminal requires trust & blocks destructive commands
    const untrusted = execProjectTerminalCommand(tmp, { command: "echo hi", trusted: false });
    assert.equal(untrusted.ok, false);
    assert.equal(untrusted.blocked, true);

    const dangerous = execProjectTerminalCommand(tmp, { command: "rm -rf /", trusted: true });
    assert.equal(dangerous.blocked, true);

    const realRun = execProjectTerminalCommand(tmp, { command: "echo aide_terminal_ok", trusted: true });
    assert.equal(realRun.ok, true);
    assert.match(realRun.stdout, /aide_terminal_ok/);

    // 2. Visual Rules, Skills & Hooks Editor (#127)
    saveAgentContextFile(tmp, ".aide/rules/security.md", "# No hardcoded secrets\n");
    saveAgentContextFile(tmp, "AGENTS.md", "# Agent instructions\n");
    const files = listAgentContextFiles(tmp);
    assert.equal(files.length, 2);
    assert.throws(() => saveAgentContextFile(tmp, "../escape.md", "bad"), /Unsupported or unsafe/);

    // 3. Deterministic Canvas Undo / Redo Stack (#73)
    const hist = new CanvasHistoryStack({ nodes: ["a"] });
    hist.push({ nodes: ["a", "b"] });
    hist.push({ nodes: ["a", "b", "c"] });
    assert.equal(hist.canUndo(), true);
    assert.deepEqual(hist.undo().nodes, ["a", "b"]);
    assert.deepEqual(hist.undo().nodes, ["a"]);
    assert.equal(hist.canRedo(), true);
    assert.deepEqual(hist.redo().nodes, ["a", "b"]);

    // 4. Multi-Language i18n Catalog (EN, PT-BR, ES, FR) (#70)
    assert.deepEqual(Object.keys(I18N_CATALOG).sort(), ["en", "es", "fr", "pt-BR"]);
    assert.equal(translateUi("pt-BR", "nav.mission"), "Missões 3D");
    assert.equal(translateUi("es", "nav.guard"), "Seguridad");
    assert.equal(translateUi("fr", "nav.ship"), "Déployer");
    assert.equal(translateUi("unknown", "nav.home"), "Home");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

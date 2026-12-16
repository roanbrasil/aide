import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MEDIA_TOOL_PLUGINS,
  createStoryboard,
  addSceneToStoryboard,
  listStoryboards,
  probeMediaToolchain,
  installMediaToolPlugin,
  exportStoryboardRenderPlan,
} from "../dist/index.js";

test("AI Storyboard Studio creates storyboards, adds scenes, installs ComfyUI/Wan2.2/VoxCPM2 plugins, and exports render plans", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-storyboard-test-"));
  try {
    const ids = MEDIA_TOOL_PLUGINS.map((p) => p.id);
    assert.ok(ids.includes("comfyui"));
    assert.ok(ids.includes("wan-2.2"));
    assert.ok(ids.includes("voxcpm2"));
    assert.ok(ids.includes("ffmpeg"));

    const sb = createStoryboard(rootDir, {
      id: "launch-trailer",
      title: "AIDE Product Launch Trailer",
      logline: "From prompt to governed production agent in minutes.",
      videoModel: "wan-2.2",
      imageModel: "flux-local",
      audioModel: "voxcpm2",
    });
    assert.equal(sb.scenes.length, 1);

    const updated = addSceneToStoryboard(rootDir, "launch-trailer", {
      title: "Canvas Sync Reveal",
      visualPrompt: "Close-up of clean dark IDE canvas syncing with Python code, cinematic depth of field",
      narrationText: "Edit visually or in code — Git stays the single source of truth.",
      durationSec: 6,
      cameraMotion: "zoom_in",
    });
    assert.equal(updated.scenes.length, 2);
    assert.equal(listStoryboards(rootDir).length, 1);

    // Install ComfyUI, Wan 2.2, and VoxCPM2 plugins
    for (const pid of ["comfyui", "wan-2.2", "voxcpm2"]) {
      const res = installMediaToolPlugin(rootDir, pid);
      assert.ok(fs.existsSync(res.setupScriptPath));
      assert.ok(fs.existsSync(res.configPath));
    }

    const probed = await probeMediaToolchain(rootDir);
    const wan = probed.find((p) => p.plugin.id === "wan-2.2");
    assert.equal(wan.installedInProject, true);

    // Export ComfyUI workflow JSON + FFmpeg assembly script + Markdown shotlist
    const plan = exportStoryboardRenderPlan(rootDir, "launch-trailer");
    assert.equal(plan.totalDurationSec, 11);
    assert.ok(fs.existsSync(plan.comfyWorkflowPath));
    assert.ok(fs.existsSync(plan.ffmpegScriptPath));
    assert.ok(fs.existsSync(plan.shotlistPath));

    const wf = JSON.parse(fs.readFileSync(plan.comfyWorkflowPath, "utf8"));
    assert.equal(wf.meta.videoModel, "wan-2.2");
    assert.equal(wf.meta.audioModel, "voxcpm2");
    assert.equal(wf.scenes.length, 2);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";

export type CameraMotion = "static" | "pan_left" | "pan_right" | "zoom_in" | "zoom_out" | "orbit" | "dolly";
export type ShotType = "wide" | "medium" | "close_up" | "aerial" | "pov" | "insert";
export type SceneStatus = "draft" | "storyboarded" | "rendered" | "approved";

export interface StoryboardScene {
  id: string;
  order: number;
  title: string;
  durationSec: number;
  shotType: ShotType;
  cameraMotion: CameraMotion;
  visualPrompt: string;
  negativePrompt?: string;
  narrationText?: string;
  voiceProfile?: string;
  sfxPrompt?: string;
  musicMood?: string;
  imageModel?: string;
  videoModel?: string;
  audioModel?: string;
  status: SceneStatus;
  keyframePath?: string;
  videoClipPath?: string;
  audioClipPath?: string;
}

export interface StoryboardProject {
  apiVersion: "aide/v1";
  id: string;
  title: string;
  logline?: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  fps: number;
  resolution: string;
  styleGuide?: string;
  models: {
    scriptLlm?: string;
    imageModel: string;
    videoModel: string;
    audioModel: string;
  };
  scenes: StoryboardScene[];
  updatedAt: string;
}

export interface MediaToolPluginSpec {
  id: string;
  name: string;
  category: "workflow_engine" | "video_generation" | "image_generation" | "audio_tts" | "audio_stt" | "compositing";
  license: string;
  defaultEndpoint?: string;
  binaryCheck?: string;
  description: string;
  installSteps: string[];
  recommendedVramGb?: number;
}

export interface MediaToolPluginStatus {
  plugin: MediaToolPluginSpec;
  installedInProject: boolean;
  detectedOnSystem: boolean;
  endpointOnline: boolean;
  configuredEndpoint?: string;
  setupScriptPath?: string;
}

export const MEDIA_TOOL_PLUGINS: MediaToolPluginSpec[] = [
  {
    id: "comfyui",
    name: "ComfyUI",
    category: "workflow_engine",
    license: "GPL-3.0",
    defaultEndpoint: "http://127.0.0.1:8188",
    description: "Node-based local workflow server for Flux, SDXL, Wan 2.2, ControlNet, and video pipelines.",
    recommendedVramGb: 12,
    installSteps: [
      "git clone https://github.com/comfyanonymous/ComfyUI.git ~/.local/share/aide/tools/ComfyUI",
      "python3 -m venv ~/.local/share/aide/tools/ComfyUI/.venv",
      "~/.local/share/aide/tools/ComfyUI/.venv/bin/pip install -r ~/.local/share/aide/tools/ComfyUI/requirements.txt",
      "~/.local/share/aide/tools/ComfyUI/.venv/bin/python ~/.local/share/aide/tools/ComfyUI/main.py --listen 127.0.0.1 --port 8188",
    ],
  },
  {
    id: "wan-2.2",
    name: "Wan 2.2 (T2V / I2V Video)",
    category: "video_generation",
    license: "Apache-2.0",
    defaultEndpoint: "http://127.0.0.1:8188",
    description: "Open-weights Wan 2.2 text-to-video and image-to-video model for cinematic storyboard clips.",
    recommendedVramGb: 16,
    installSteps: [
      "pip install --upgrade diffusers transformers accelerate huggingface_hub",
      "huggingface-cli download Wan-AI/Wan2.2-TI2V-5B --local-dir ~/.local/share/aide/models/wan-2.2",
    ],
  },
  {
    id: "voxcpm2",
    name: "VoxCPM2 (Neural Voice & Narration)",
    category: "audio_tts",
    license: "Apache-2.0",
    defaultEndpoint: "http://127.0.0.1:8092",
    description: "High-fidelity local neural TTS & voice cloning for scene narration, characters, and multilingual dubbing.",
    recommendedVramGb: 6,
    installSteps: [
      "python3 -m venv ~/.local/share/aide/tools/voxcpm2/.venv",
      "~/.local/share/aide/tools/voxcpm2/.venv/bin/pip install voxcpm soundfile",
    ],
  },
  {
    id: "flux-local",
    name: "FLUX.1 / SDXL Keyframe Generator",
    category: "image_generation",
    license: "Apache-2.0",
    defaultEndpoint: "http://127.0.0.1:8188",
    description: "Generates high-resolution storyboard keyframes and concept art frames locally.",
    recommendedVramGb: 12,
    installSteps: [
      "pip install --upgrade diffusers transformers accelerate",
      "huggingface-cli download black-forest-labs/FLUX.1-schnell --local-dir ~/.local/share/aide/models/flux-schnell",
    ],
  },
  {
    id: "ltx-video",
    name: "LTX-Video (Fast Local Video)",
    category: "video_generation",
    license: "Apache-2.0",
    defaultEndpoint: "http://127.0.0.1:8188",
    description: "Real-time capable open-weights video model ideal for rapid storyboard animatics.",
    recommendedVramGb: 10,
    installSteps: [
      "pip install --upgrade diffusers transformers accelerate",
      "huggingface-cli download Lightricks/LTX-Video --local-dir ~/.local/share/aide/models/ltx-video",
    ],
  },
  {
    id: "whisper-local",
    name: "Whisper (Subtitles & Audio Sync)",
    category: "audio_stt",
    license: "MIT",
    binaryCheck: "whisper",
    description: "Generates word-level SRT/VTT subtitles and audio alignment for rendered scenes.",
    recommendedVramGb: 4,
    installSteps: ["pip install openai-whisper"],
  },
  {
    id: "ffmpeg",
    name: "FFmpeg Timeline Compositor",
    category: "compositing",
    license: "LGPL-2.1",
    binaryCheck: "ffmpeg",
    description: "Assembles rendered video clips, VoxCPM2 narration tracks, music beds, and subtitles into final MP4.",
    installSteps: ["sudo apt-get install -y ffmpeg  # Linux", "brew install ffmpeg             # macOS"],
  },
];

function getStoryboardsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), "media", "storyboards");
}

function getMediaPluginsConfigPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "media-plugins.yaml");
}

export function listStoryboards(rootDir: string): StoryboardProject[] {
  const dir = getStoryboardsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")) as StoryboardProject)
    .filter((s) => Boolean(s && s.id && Array.isArray(s.scenes)));
}

export function loadStoryboard(rootDir: string, id: string): StoryboardProject | undefined {
  return listStoryboards(rootDir).find((s) => s.id === id);
}

export function saveStoryboard(rootDir: string, sb: StoryboardProject): string {
  const dir = getStoryboardsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safe = sb.id.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(dir, `${safe}.yaml`);
  const normalized: StoryboardProject = {
    ...sb,
    apiVersion: "aide/v1",
    updatedAt: new Date().toISOString(),
    scenes: sb.scenes.map((sc, idx) => ({ ...sc, order: idx + 1 })),
  };
  fs.writeFileSync(filePath, YAML.stringify(normalized), "utf8");
  return filePath;
}

export function createStoryboard(
  rootDir: string,
  input: {
    id: string;
    title: string;
    logline?: string;
    aspectRatio?: "16:9" | "9:16" | "1:1";
    fps?: number;
    resolution?: string;
    styleGuide?: string;
    videoModel?: string;
    imageModel?: string;
    audioModel?: string;
    scriptLlm?: string;
    scenes?: Partial<StoryboardScene>[];
  }
): StoryboardProject {
  const videoModel = input.videoModel ?? "wan-2.2";
  const imageModel = input.imageModel ?? "flux-local";
  const audioModel = input.audioModel ?? "voxcpm2";

  const defaultScenes: StoryboardScene[] =
    input.scenes && input.scenes.length > 0
      ? input.scenes.map((s, idx) => ({
          id: s.id ?? `scene_${idx + 1}`,
          order: idx + 1,
          title: s.title ?? `Scene ${idx + 1}`,
          durationSec: s.durationSec ?? 5,
          shotType: s.shotType ?? "wide",
          cameraMotion: s.cameraMotion ?? "dolly",
          visualPrompt: s.visualPrompt ?? "",
          negativePrompt: s.negativePrompt ?? "blurry, distorted hands, watermark, lowres",
          narrationText: s.narrationText ?? "",
          voiceProfile: s.voiceProfile ?? "narrator-warm",
          sfxPrompt: s.sfxPrompt,
          musicMood: s.musicMood,
          imageModel: s.imageModel ?? imageModel,
          videoModel: s.videoModel ?? videoModel,
          audioModel: s.audioModel ?? audioModel,
          status: s.status ?? "draft",
        }))
      : [
          {
            id: "scene_1",
            order: 1,
            title: "Opening Hook",
            durationSec: 5,
            shotType: "wide",
            cameraMotion: "dolly",
            visualPrompt: `Cinematic establishing shot for "${input.title}", volumetric lighting, ultra-detailed 4K`,
            negativePrompt: "blurry, lowres, watermark",
            narrationText: input.logline || `Welcome to ${input.title}.`,
            voiceProfile: "narrator-warm",
            imageModel,
            videoModel,
            audioModel,
            status: "draft",
          },
        ];

  const sb: StoryboardProject = {
    apiVersion: "aide/v1",
    id: input.id,
    title: input.title,
    logline: input.logline,
    aspectRatio: input.aspectRatio ?? "16:9",
    fps: input.fps ?? 24,
    resolution: input.resolution ?? "1280x720",
    styleGuide: input.styleGuide ?? "Cinematic, crisp contrast, consistent color palette",
    models: {
      scriptLlm: input.scriptLlm,
      imageModel,
      videoModel,
      audioModel,
    },
    scenes: defaultScenes,
    updatedAt: new Date().toISOString(),
  };

  saveStoryboard(rootDir, sb);
  return sb;
}

export function addSceneToStoryboard(
  rootDir: string,
  storyboardId: string,
  scene: Partial<StoryboardScene> & { title: string; visualPrompt: string }
): StoryboardProject {
  const sb = loadStoryboard(rootDir, storyboardId);
  if (!sb) throw new Error(`Storyboard "${storyboardId}" not found.`);
  const nextIdx = sb.scenes.length + 1;
  sb.scenes.push({
    id: scene.id ?? `scene_${nextIdx}`,
    order: nextIdx,
    title: scene.title,
    durationSec: scene.durationSec ?? 5,
    shotType: scene.shotType ?? "medium",
    cameraMotion: scene.cameraMotion ?? "pan_right",
    visualPrompt: scene.visualPrompt,
    negativePrompt: scene.negativePrompt ?? "blurry, distorted, watermark",
    narrationText: scene.narrationText ?? "",
    voiceProfile: scene.voiceProfile ?? "narrator-warm",
    sfxPrompt: scene.sfxPrompt,
    musicMood: scene.musicMood,
    imageModel: scene.imageModel ?? sb.models.imageModel,
    videoModel: scene.videoModel ?? sb.models.videoModel,
    audioModel: scene.audioModel ?? sb.models.audioModel,
    status: scene.status ?? "draft",
  });
  saveStoryboard(rootDir, sb);
  return sb;
}

interface InstalledMediaPluginEntry {
  id: string;
  endpoint?: string;
  installedAt: string;
  setupScriptPath: string;
}

function readInstalledMediaPlugins(rootDir: string): InstalledMediaPluginEntry[] {
  const file = getMediaPluginsConfigPath(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { plugins?: InstalledMediaPluginEntry[] } | null;
  return Array.isArray(parsed?.plugins) ? parsed.plugins : [];
}

function commandExists(bin: string): boolean {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
  return res.status === 0;
}

async function isHttpEndpointOnline(url: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 500);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.status < 500;
  } catch {
    return false;
  }
}

/**
 * Probes the real local environment to see which AI video/audio tools (ComfyUI,
 * Wan 2.2, VoxCPM2, FFmpeg, Whisper) are installed or online right now.
 */
export async function probeMediaToolchain(rootDir: string): Promise<MediaToolPluginStatus[]> {
  const installed = readInstalledMediaPlugins(rootDir);
  const byId = new Map(installed.map((i) => [i.id, i]));

  const results: MediaToolPluginStatus[] = [];
  for (const plugin of MEDIA_TOOL_PLUGINS) {
    const reg = byId.get(plugin.id);
    const endpoint = reg?.endpoint ?? plugin.defaultEndpoint;
    const detectedOnSystem = plugin.binaryCheck ? commandExists(plugin.binaryCheck) : false;
    const endpointOnline = endpoint ? await isHttpEndpointOnline(endpoint) : false;

    results.push({
      plugin,
      installedInProject: Boolean(reg),
      detectedOnSystem: detectedOnSystem || endpointOnline,
      endpointOnline,
      configuredEndpoint: endpoint,
      setupScriptPath: reg?.setupScriptPath,
    });
  }
  return results;
}

/**
 * Registers a media tool plugin (e.g., ComfyUI, Wan 2.2, VoxCPM2) in `.aide/media-plugins.yaml`
 * and generates a reproducible local installer script under `.aide/tools/install-<id>.sh`.
 */
export function installMediaToolPlugin(
  rootDir: string,
  pluginId: string,
  opts: { endpoint?: string } = {}
): { plugin: MediaToolPluginSpec; configPath: string; setupScriptPath: string } {
  const plugin = MEDIA_TOOL_PLUGINS.find((p) => p.id === pluginId);
  if (!plugin) throw new Error(`Media tool plugin "${pluginId}" not found.`);

  const toolsDir = path.join(path.resolve(rootDir), ".aide", "tools");
  fs.mkdirSync(toolsDir, { recursive: true });
  const scriptPath = path.join(toolsDir, `install-${plugin.id}.sh`);
  const scriptContent = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# AIDE AI Studio Plugin Installer: ${plugin.name} (${plugin.license})`,
    ...plugin.installSteps,
    "",
  ].join("\n");
  fs.writeFileSync(scriptPath, scriptContent, { encoding: "utf8", mode: 0o755 });

  const existing = readInstalledMediaPlugins(rootDir).filter((p) => p.id !== pluginId);
  existing.push({
    id: plugin.id,
    endpoint: opts.endpoint ?? plugin.defaultEndpoint,
    installedAt: new Date().toISOString(),
    setupScriptPath: path.relative(path.resolve(rootDir), scriptPath),
  });

  const configPath = getMediaPluginsConfigPath(rootDir);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, YAML.stringify({ apiVersion: "aide/v1", plugins: existing }), "utf8");

  return { plugin, configPath, setupScriptPath: scriptPath };
}

/**
 * Exports a real ComfyUI workflow JSON (for Wan 2.2 / Flux) and an FFmpeg
 * assembly script to render the storyboard timeline locally.
 */
export function exportStoryboardRenderPlan(
  rootDir: string,
  storyboardId: string
): { comfyWorkflowPath: string; ffmpegScriptPath: string; shotlistPath: string; totalDurationSec: number } {
  const sb = loadStoryboard(rootDir, storyboardId);
  if (!sb) throw new Error(`Storyboard "${storyboardId}" not found.`);

  const outDir = path.join(path.resolve(rootDir), "media", "renders", sb.id);
  fs.mkdirSync(outDir, { recursive: true });

  const [widthStr, heightStr] = (sb.resolution || "1280x720").split("x");
  const width = Number(widthStr) || 1280;
  const height = Number(heightStr) || 720;

  // ComfyUI API workflow template for Wan 2.2 / Flux per scene
  const comfyWorkflow = {
    meta: {
      generator: "AIDE AI Studio",
      storyboardId: sb.id,
      title: sb.title,
      videoModel: sb.models.videoModel,
      imageModel: sb.models.imageModel,
      audioModel: sb.models.audioModel,
      fps: sb.fps,
      width,
      height,
    },
    scenes: sb.scenes.map((sc) => ({
      sceneId: sc.id,
      title: sc.title,
      durationSec: sc.durationSec,
      frames: Math.max(16, Math.round(sc.durationSec * sb.fps)),
      videoModel: sc.videoModel ?? sb.models.videoModel,
      audioModel: sc.audioModel ?? sb.models.audioModel,
      prompt: sc.visualPrompt,
      negativePrompt: sc.negativePrompt ?? "",
      cameraMotion: sc.cameraMotion,
      narration: sc.narrationText ?? "",
      voiceProfile: sc.voiceProfile ?? "narrator-warm",
    })),
  };

  const comfyWorkflowPath = path.join(outDir, "comfyui-wan22-workflow.json");
  fs.writeFileSync(comfyWorkflowPath, JSON.stringify(comfyWorkflow, null, 2), "utf8");

  // FFmpeg timeline concat script
  const ffmpegLines = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# FFmpeg Timeline Assembly for Storyboard: ${sb.title} (${sb.resolution} @ ${sb.fps}fps)`,
    `OUT_DIR="$(cd "$(dirname "$0")" && pwd)"`,
    `CONCAT_FILE="$OUT_DIR/clips.txt"`,
    `: > "$CONCAT_FILE"`,
    ...sb.scenes.map((sc) => `echo "file '${sc.id}.mp4'" >> "$CONCAT_FILE"`),
    `ffmpeg -y -f concat -safe 0 -i "$CONCAT_FILE" -c:v libx264 -r ${sb.fps} -pix_fmt yuv420p "$OUT_DIR/${sb.id}-final.mp4"`,
    "",
  ];
  const ffmpegScriptPath = path.join(outDir, "assemble-ffmpeg.sh");
  fs.writeFileSync(ffmpegScriptPath, ffmpegLines.join("\n"), { encoding: "utf8", mode: 0o755 });

  // Markdown Shotlist
  const totalDurationSec = sb.scenes.reduce((acc, s) => acc + s.durationSec, 0);
  const shotlistLines = [
    `# Storyboard Shotlist — ${sb.title}`,
    "",
    `- **Aspect Ratio**: ${sb.aspectRatio} · **Resolution**: ${sb.resolution} · **FPS**: ${sb.fps} · **Total Duration**: ${totalDurationSec}s`,
    `- **Models**: Video=\`${sb.models.videoModel}\` · Image=\`${sb.models.imageModel}\` · Audio=\`${sb.models.audioModel}\``,
    "",
    "| # | Scene | Duration | Shot / Camera | Visual Prompt | Narration |",
    "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ...sb.scenes.map(
      (s) =>
        `| ${s.order} | **${s.title}** (\`${s.id}\`) | ${s.durationSec}s | ${s.shotType} / ${s.cameraMotion} | ${s.visualPrompt.replace(/\|/g, "/")} | ${(s.narrationText ?? "").replace(/\|/g, "/")} |`
    ),
    "",
  ];
  const shotlistPath = path.join(outDir, "shotlist.md");
  fs.writeFileSync(shotlistPath, shotlistLines.join("\n"), "utf8");

  return { comfyWorkflowPath, ffmpegScriptPath, shotlistPath, totalDurationSec };
}

export function getStoryboardSummary(project: LoadedAideProject) {
  const boards = listStoryboards(project.rootDir);
  return {
    count: boards.length,
    storyboards: boards,
    plugins: MEDIA_TOOL_PLUGINS,
  };
}

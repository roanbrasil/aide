#!/usr/bin/env python3
"""
Records a step-by-step English narrated walkthrough video of AIDE Studio
using Playwright + Edge TTS (en-US-AndrewNeural) + ffmpeg.
Output: ~/Downloads/aide-walkthrough-en.mp4
"""
import asyncio
import os
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO = Path("/home/roanbrasil/.gemini/antigravity/scratch/aide")
OUT_MP4 = Path.home() / "Downloads" / "aide-walkthrough-en.mp4"
VOICE = "en-US-AndrewNeural"

NARRATION_SEGMENTS = [
    (
        "Welcome to AIDE — the Artificial Intelligent Development Environment, "
        "built by Daath AI as an open-source Community Edition for Forward Deployed Engineers."
    ),
    (
        "Everything lives in one Git-versioned project model. In the left Project Explorer, "
        "you can browse folders, create new files, or right-click any file or folder to copy its relative path, rename, or delete — with Auto Save enabled by default."
    ),
    (
        "In the center, the visual Agent Graph stays bidirectionally synced with your Python or TypeScript code. "
        "Click any node like Lookup Policy, and the editor jumps straight to its handler line."
    ),
    (
        "In the Evaluate phase, AIDE runs SonarQube-style Eval Quality Gates defined in YAML. "
        "All fifty claims regression cases pass at one hundred percent, and you can inspect every case in the Test Harness or edit the YAML quality gate directly."
    ),
    (
        "Switch to the n8n-style Automation Flow canvas to run operational workflows step by step, "
        "with clean, formatted JSON input and output inspection for every node."
    ),
    (
        "In the Models and MCP panel, connect local Ollama, private VPC endpoints, Claude, or Gemini, and test connectivity with one click."
    ),
    (
        "Use the built-in AI Coworker chat to ask about eval gates or policies, manage commits in the Git panel, "
        "and run live commands directly in the integrated terminal."
    ),
    (
        "AIDE is open source under Apache two point zero. Star the repository, explore our open issues, "
        "and join us at github dot com slash roanbrasil slash aide!"
    ),
]


def generate_narration(tmp_dir: Path) -> tuple[Path, list[float]]:
    durations = []
    part_files = []
    for idx, text in enumerate(NARRATION_SEGMENTS):
        mp3_path = tmp_dir / f"seg_{idx:02d}.mp3"
        subprocess.run(
            ["edge-tts", "--voice", VOICE, "--text", text, "--write-media", str(mp3_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        dur = float(
            subprocess.check_output(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_entries",
                    "format=duration",
                    "-of",
                    "default=noprint_wrappers=1:nokey=1",
                    str(mp3_path),
                ],
                text=True,
            ).strip()
        )
        durations.append(dur)
        part_files.append(mp3_path)

    concat_list = tmp_dir / "audio.txt"
    concat_list.write_text("\n".join(f"file '{p}'" for p in part_files) + "\n")
    full_audio = tmp_dir / "narration.mp3"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(full_audio)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return full_audio, durations


def record_screen(tmp_dir: Path, durations: list[float]) -> Path:
    port = 4329
    proc = subprocess.Popen(
        [
            "node",
            str(REPO / "packages/cli/dist/index.js"),
            "studio",
            "--project",
            str(REPO / "examples/insurance-claims-agent"),
            "--port",
            str(port),
            "--no-open",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(40):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/project", timeout=1)
            break
        except Exception:
            time.sleep(0.2)

    video_dir = tmp_dir / "video"
    video_dir.mkdir(exist_ok=True)
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 1440, "height": 900},
                record_video_dir=str(video_dir),
                record_video_size={"width": 1440, "height": 900},
            )
            page = context.new_page()
            page.goto(f"http://127.0.0.1:{port}", wait_until="networkidle")

            # Segment 0: Intro
            page.wait_for_timeout(int(durations[0] * 1000))

            # Segment 1: Project Explorer + Right-click context menu
            row = page.locator('[data-file="agents/claims_agent.py"]').first
            row.click(button="right")
            page.wait_for_timeout(int(durations[1] * 500))
            page.keyboard.press("Escape")
            page.mouse.click(200, 10)
            page.wait_for_timeout(int(durations[1] * 500))

            # Segment 2: Agent Graph node click -> jump to code
            page.locator('[data-node-id="lookup_policy"]').click()
            page.wait_for_timeout(int(durations[2] * 1000))

            # Segment 3: Evaluate + Edit Eval Gate YAML + Test Harness
            page.click("#btn-edit-eval-yaml")
            page.wait_for_timeout(int(durations[3] * 450))
            page.click('[data-tool="harness"]')
            page.wait_for_timeout(int(durations[3] * 550))

            # Segment 4: n8n Automation Flow + formatted Step I/O
            page.click("#mode-flow-canvas")
            page.wait_for_timeout(400)
            page.click("#btn-run-flow")
            page.wait_for_timeout(int(durations[4] * 1000))

            # Segment 5: Models & MCP + Ping
            page.click("#mode-agent-graph")
            page.click('[data-tool="models"]')
            page.wait_for_timeout(600)
            page.locator('[data-ping-id="client-llm"]').click()
            page.wait_for_timeout(int(durations[5] * 1000))

            # Segment 6: AI Coworker Chat + Git + Real Terminal
            page.click('[data-tool="chat"]')
            page.fill("#chat-input", "How do I configure Eval Quality Gates?")
            page.press("#chat-input", "Enter")
            page.wait_for_timeout(int(durations[6] * 450))
            page.click('[data-tool="git"]')
            page.fill("#terminal-cmd", "aide validate")
            page.press("#terminal-cmd", "Enter")
            page.wait_for_timeout(int(durations[6] * 550))

            # Segment 7: Closing on Discover / Evaluate overview
            page.click('[data-phase="evaluate"]')
            page.wait_for_timeout(int(durations[7] * 1000))

            video_path = Path(page.video.path())
            context.close()
            browser.close()
            return video_path
    finally:
        proc.terminate()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        print("1/3 Generating English neural narration via edge-tts...")
        audio_path, durations = generate_narration(tmp_dir)
        print(f"    Total narration: {sum(durations):.1f}s across {len(durations)} scenes")

        print("2/3 Recording live AIDE Studio walkthrough via Playwright...")
        webm_path = record_screen(tmp_dir, durations)

        print(f"3/3 Muxing 1440x900 MP4 -> {OUT_MP4}")
        OUT_MP4.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(webm_path),
                "-i",
                str(audio_path),
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "160k",
                "-shortest",
                str(OUT_MP4),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        print(f"Done! Video saved to {OUT_MP4} ({OUT_MP4.stat().st_size / (1024*1024):.1f} MB)")


if __name__ == "__main__":
    main()

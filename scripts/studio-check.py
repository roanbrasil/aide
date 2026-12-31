"""Run after npm run build. Requires Playwright and Chromium. Saves sample screenshots."""
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright

SERVER = """
import {startStudioServer} from './packages/studio/dist/server.js';
const server = await startStudioServer({projectDir:process.argv[1],host:'127.0.0.1',port:0});
console.log(server.url);
"""


# Every workspace the rail must offer, in order. A new tab is added here on purpose,
# so the check fails when one disappears or is renamed, not when one is added.
EXPECTED_TABS = [
    "Home", "Build", "Factory", "Mission 3D", "Arena Lab", "Ecosystem", "Coworker", "Board",
    "AI Studio", "Plugins", "Ayllu", "Evals", "Guard", "Ship",
]


APPROVAL_FLOW = """apiVersion: aide/v1
id: approval-check
name: Approval check
trigger:
  type: manual
nodes:
  - {id: start, type: trigger, label: Start, position: {x: 0, y: 0}}
  - {id: review, type: human_approval, label: Review the claim, position: {x: 200, y: 0}}
  - {id: record, type: action, label: Record, action: log, position: {x: 400, y: 0}}
edges:
  - {from: start, to: review}
  - {from: review, to: record}
"""


def check_approvals(page, project):
    """Pause a flow, then approve and resume it from the Guard page."""
    flow_file = project / "flows" / "approval-check.yaml"
    flow_file.write_text(APPROVAL_FLOW)
    run = subprocess.run(["node", "packages/cli/dist/index.js", "flow", "run", "approval-check", "--project",
                          str(project), "--payload", '{"failed":2}', "--simulate", "--json"], capture_output=True, text=True)
    assert run.returncode == 2, run.stdout + run.stderr
    page.locator("#rail").get_by_text("Evals", exact=True).click()
    page.locator("#rail").get_by_text("Guard", exact=True).click()
    item = page.locator("[data-approval]").first
    item.get_by_text("Approve", exact=True).click()
    page.locator("#toasts").get_by_text("Enter your name", exact=False).wait_for()
    page.screenshot(path=Path(os.environ.get("AIDE_SCREENSHOTS", "studio-checks")) / "guard-approval.png")
    page.locator("#approvals-reviewer").fill("fixture-reviewer")
    item.get_by_text("Approve", exact=True).click()
    with page.expect_response(lambda r: r.url.endswith("/api/flow/resume")) as resumed:
        page.locator("[data-approval]").first.get_by_text("Resume flow", exact=True).click()
    assert resumed.value.json()["status"] == "completed", resumed.value.json()
    page.get_by_text("No approvals waiting.", exact=True).wait_for()
    flow_file.unlink()


def check(browser, url, project, output, width, height):
    page = browser.new_page(viewport={"width": width, "height": height})
    page.set_default_timeout(40000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(url)
    page.locator("#collab-bar").wait_for()
    rail = page.locator("#rail")
    rail.locator(".station").first.wait_for()
    labels = rail.locator(".station").all_text_contents()
    assert labels == EXPECTED_TABS, labels
    page.locator("#menubar").get_by_text("Run", exact=True).first.click()
    page.get_by_text("Agent Live Studio", exact=False).first.click()
    live = page.frame_locator('iframe[title="Agent Live Studio"]')
    live.locator("#add").click()
    assert live.locator("textarea").count() == 2
    live.locator("#close").click()
    for label in labels:
        page.evaluate("window.previousPage = document.querySelector('#page').firstElementChild")
        rail.get_by_text(label, exact=True).click()
        if label != "Build":
            page.wait_for_function("""() => {
              const first = document.querySelector('#page').firstElementChild;
              return first && first !== window.previousPage;
            }""")
        else:
            page.locator("#build-bar").wait_for()
        page.wait_for_timeout(300)
        assert rail.locator(".station.on").inner_text() == label
        assert page.locator("#toolbar #collab-bar").count() == 1
        if label == "Factory":
            page.locator("#page .factory-canvas-card").wait_for()
        if label == "Arena Lab":
            page.locator("#page").get_by_text("No data", exact=True).first.wait_for()
        bounds = page.evaluate("""() => ['#toolbar','#rail','#page'].map(s=>{
          const e=document.querySelector(s);
          return [s,e.scrollWidth-e.clientWidth,e.scrollHeight-e.clientHeight];
        })""")
        assert all(dx <= 1 for _, dx, _ in bounds), (label, bounds)
        assert bounds[1][2] == 0, "workspace selector clipped"
        if label == "Arena Lab":
            page.get_by_placeholder("Test any prompt", exact=False).fill("Summarize this test")
            page.get_by_text("Scan & Route", exact=False).first.click()
            page.locator("#page pre").filter(has_text='"firewall"').first.wait_for()
        if width == 1440 and label in ("Evals", "Guard", "Ship"):
            button, endpoint = {
                "Evals": ("Run evals", "/api/eval/run"),
                "Guard": ("Validate all", "/api/validate/run"),
                "Ship": ("Pack release", "/api/deploy/pack"),
            }[label]
            with page.expect_response(lambda r: r.url.endswith(endpoint)) as response:
                page.locator("#page").get_by_text(button, exact=True).first.click()
            assert response.value.ok, endpoint
            body = response.value.json()
            print(label, body.get("status"), body.get("passed"), body.get("failed"), flush=True)
            if label == "Evals":
                assert body["failed"] == 0 and body["passed"] > 0
            elif label == "Guard":
                assert body["passed"]
            else:
                assert body["status"] == "blocked_by_gates"
                assert [g["name"] for g in body["gates"] if not g["passed"]] == ["human_approval"]
                subprocess.run(["node", "packages/cli/dist/index.js", "deploy", "approve",
                                "--target", "client-vpc", "--by", "fixture-reviewer",
                                "--project", str(project)], check=True)
                with page.expect_response(lambda r: r.url.endswith(endpoint)) as approved:
                    page.locator("#page").get_by_text(button, exact=True).first.click()
                assert approved.value.json()["status"] == "packaged"
            if label == "Guard":
                check_approvals(page, project)
            page.wait_for_timeout(400)
        print(width, label, bounds, flush=True)
        page.screenshot(path=output / f"{width}-{label.replace(' ', '-')}.png")
    page.route("**/api/telemetry/live", lambda route: route.fulfill(status=503, json={}))
    rail.get_by_text("Arena Lab", exact=True).click()
    page.locator("#page").get_by_text("Unavailable", exact=True).first.wait_for()
    assert "100%" not in page.locator("#page").inner_text()
    page.locator("#collab-bar").get_by_text("DVR", exact=True).click()
    page.locator("#aide-dvr-modal").wait_for()
    page.locator("#aide-dvr-modal").get_by_text("Close", exact=True).click()
    assert not errors, errors
    page.close()


if __name__ == "__main__":
    output = Path(os.environ.get("AIDE_SCREENSHOTS", "studio-checks"))
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
        project = Path(root) / "sample"
        shutil.copytree("examples/insurance-claims-agent", project,
                        ignore=shutil.ignore_patterns(".aide", "bundles", ".env"))
        server = subprocess.Popen(["node", "--input-type=module", "-e", SERVER, str(project)],
                                  env={**os.environ, "HOME": root, "USERPROFILE": root},
                                  stdout=subprocess.PIPE, text=True)
        try:
            url = server.stdout.readline().strip()
            browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
            for viewport in [(1440, 900), (1024, 720)]:
                check(browser, url, project, output, *viewport)
            browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)

import "./isolated-home.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  configureBoardSource,
  syncBoardFromExternal,
  mapExternalStatusToColumn,
  connectAccount,
  loadBoard,
} from "../dist/index.js";

function makeTempProject() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-boardsync-test-"));
  const project = {
    rootDir,
    manifest: {
      name: "boardsync-test",
      version: "0.7.0",
      network: { mode: "closed", allowedEndpoints: [] }, // loopback allowed
      models: [],
      agents: [],
      tools: [],
      connectors: [],
      plugins: [],
    },
    discovery: [],
    contracts: [],
    evals: [],
    policies: [],
    flows: [],
    hooks: [],
    deployTargets: [],
    graphs: [],
  };
  return { project, cleanup: () => fs.rmSync(rootDir, { recursive: true, force: true }) };
}

test("Board Sync maps GitHub, GitLab, and Jira statuses/labels to Kanban columns", () => {
  assert.equal(mapExternalStatusToColumn("open", ["in-progress"]), "in_progress");
  assert.equal(mapExternalStatusToColumn("open", ["review"]), "review");
  assert.equal(mapExternalStatusToColumn("open", ["blocked"]), "blocked");
  assert.equal(mapExternalStatusToColumn("closed", []), "done");
  assert.equal(mapExternalStatusToColumn("open", [], "In Progress"), "in_progress");
  assert.equal(mapExternalStatusToColumn("open", [], "Done"), "done");
});

test("Board Sync imports live issues from GitHub, GitLab, and Jira using Connected Account tokens", async () => {
  let receivedAuth = "";
  const srv = http.createServer((req, res) => {
    receivedAuth = String(req.headers.authorization || req.headers["private-token"] || "");
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url.includes("/repos/")) {
      res.end(
        JSON.stringify([
          {
            number: 42,
            title: "Add PII redaction to claims node",
            state: "open",
            html_url: "https://github.com/org/repo/issues/42",
            labels: [{ name: "in-progress" }, { name: "P1" }],
            assignee: { login: "alice" },
          },
          {
            number: 43,
            title: "PR should be ignored",
            state: "open",
            html_url: "https://github.com/org/repo/pull/43",
            pull_request: { url: "..." },
          },
        ])
      );
      return;
    }
    if (req.url.includes("/api/v4/projects/")) {
      res.end(
        JSON.stringify([
          {
            iid: 7,
            title: "Configure air-gap bundle",
            state: "opened",
            web_url: "https://gitlab.internal/org/proj/-/issues/7",
            labels: ["review"],
            assignee: { username: "bob" },
          },
        ])
      );
      return;
    }
    if (req.url.includes("/rest/api/3/search")) {
      res.end(
        JSON.stringify({
          issues: [
            {
              key: "CLM-101",
              fields: {
                summary: "SOC2 evidence export",
                status: { name: "Done" },
                labels: ["compliance"],
                assignee: { displayName: "Carol" },
              },
            },
          ],
        })
      );
      return;
    }
    res.end("[]");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${srv.address().port}`;

  const { project, cleanup } = makeTempProject();
  try {
    // Connect GitHub account via SecretStore
    connectAccount(project.rootDir, {
      id: "gh-work",
      provider: "github",
      label: "Work GitHub",
      accountIdentifier: "org/repo",
      token: "ghp_test_board_token",
    });

    // 1. GitHub sync
    configureBoardSource(project.rootDir, {
      provider: "github",
      target: "org/repo",
      baseUrl,
      accountId: "gh-work",
    });
    const ghSync = await syncBoardFromExternal(project);
    assert.equal(ghSync.imported, 1); // PR #43 ignored
    assert.equal(receivedAuth, "Bearer ghp_test_board_token");
    const ghTask = loadBoard(project.rootDir).tasks.find((t) => t.id === "GH-42");
    assert.ok(ghTask);
    assert.equal(ghTask.column, "in_progress");
    assert.equal(ghTask.priority, "high");
    assert.equal(ghTask.externalRef.provider, "github");

    // 2. GitLab sync
    const glSync = await syncBoardFromExternal(project, {
      sourceOverride: { provider: "gitlab", target: "org/proj", baseUrl },
      token: "glpat_test",
    });
    assert.equal(glSync.imported, 1);
    assert.equal(receivedAuth, "glpat_test");
    const glTask = loadBoard(project.rootDir).tasks.find((t) => t.id === "GL-7");
    assert.equal(glTask.column, "review");

    // 3. Jira sync
    const jiraSync = await syncBoardFromExternal(project, {
      sourceOverride: { provider: "jira", target: "CLM", baseUrl },
      token: "jira_token",
    });
    assert.equal(jiraSync.imported, 1);
    const jiraTask = loadBoard(project.rootDir).tasks.find((t) => t.id === "CLM-101");
    assert.equal(jiraTask.column, "done");
    assert.equal(jiraTask.externalRef.provider, "jira");
  } finally {
    await new Promise((r) => srv.close(r));
    cleanup();
  }
});

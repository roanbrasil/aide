import { gitPanel } from "../git.js";
import path from "node:path";
import {
  generateGitReleaseNotes,
  computeGitHotspots,
  computeContributorStats,
  lintConventionalCommit,
  recordDvrFrame,
  listDvrSessions,
  scrubDvrSession,
  diffDvrFrames,
  exportDvrMarkdown,
  reviewGitDiff,
  createMobilePairingToken,
  startAylluDiscussion,
  postAylluMessage,
  listAylluDiscussions,
  rememberAylluFact,
  recallAylluFacts,
  routeAylluWork,
  chaskiUpsertDocument,
  chaskiSemanticQuery,
  getChaskiStats,
  buildAnpAgentCard,
  createAnpEnvelope,
  verifyAnpEnvelope,
  scaffoldProjectFromIdea,
  getAylluOpsSnapshot,
  claimTicketLease,
  recordLeaseSignal,
  handoffTicketLease,
  recordCandidateReview,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function collabRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, port, token, collab } = ctx;

  if (pathname === "/api/git/changelog" && req.method === "GET") {
    return sendJson(res, 200, generateGitReleaseNotes(projectDir));
  }

  if (pathname === "/api/git/panel" && req.method === "POST") {
    const body = JSON.parse(await readBody(req));
    return sendJson(res, 200, await gitPanel(projectDir, body));
  }

  if (pathname === "/api/git/insights" && req.method === "GET") {
    return sendJson(res, 200, {
      hotspots: computeGitHotspots(projectDir, { top: 10 }),
      contributors: computeContributorStats(projectDir),
    });
  }

  if (pathname === "/api/git/commit-lint" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, lintConventionalCommit(String(body.message ?? "")));
  }

  // --- Real-Time Collaborative Editing (Google Docs-style over SSE) ---
  if (pathname === "/api/collab/stream" && req.method === "GET") {
    const peerId = urlObj.searchParams.get("peerId") ?? undefined;
    const name = urlObj.searchParams.get("name") ?? undefined;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    const peer = collab.joinPeer({ peerId, name });
    res.write(`data: ${JSON.stringify({ type: "presence.snapshot", peer, peers: collab.listPeers() })}\n\n`);
    const unsub = collab.subscribe((ev) => {
      try {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      } catch {
        // client closed
      }
    });
    const hb = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(hb);
      }
    }, 20_000);
    req.on("close", () => {
      clearInterval(hb);
      unsub();
      collab.leavePeer(peer.peerId);
    });
    return;
  }

  if (pathname === "/api/collab/peers" && req.method === "GET") {
    return sendJson(res, 200, { peers: collab.listPeers() });
  }

  if (pathname === "/api/collab/join" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const peer = collab.joinPeer({
      peerId: typeof body.peerId === "string" ? body.peerId : undefined,
      name: typeof body.name === "string" ? body.name : undefined,
    });
    return sendJson(res, 200, { peer, peers: collab.listPeers() });
  }

  if (pathname === "/api/collab/cursor" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const peer = collab.updateCursor(String(body.peerId ?? ""), {
      activeFile: typeof body.activeFile === "string" ? body.activeFile : undefined,
      cursorLine: typeof body.cursorLine === "number" ? body.cursorLine : undefined,
      cursorCol: typeof body.cursorCol === "number" ? body.cursorCol : undefined,
      selectionEndLine: typeof body.selectionEndLine === "number" ? body.selectionEndLine : undefined,
      selectionEndCol: typeof body.selectionEndCol === "number" ? body.selectionEndCol : undefined,
    });
    return sendJson(res, 200, { peer, peers: collab.listPeers() });
  }

  if (pathname === "/api/collab/follow" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const peer = collab.setFollowTarget(
      String(body.peerId ?? ""),
      typeof body.targetPeerId === "string" ? body.targetPeerId : null
    );
    return sendJson(res, 200, { peer, peers: collab.listPeers() });
  }

  if (pathname === "/api/collab/edit" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const result = collab.applyEdit({
      relPath: String(body.relPath ?? ""),
      content: String(body.content ?? ""),
      baseRevision: typeof body.baseRevision === "number" ? body.baseRevision : undefined,
      peerId: String(body.peerId ?? "anonymous"),
      peerName: typeof body.peerName === "string" ? body.peerName : undefined,
    });
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/collab/leave" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, { left: collab.leavePeer(String(body.peerId ?? "")) });
  }

  // --- Time-Travel Session DVR ---
  if (pathname === "/api/dvr/sessions" && req.method === "GET") {
    return sendJson(res, 200, {
      activeSessionId: collab.getDvrSessionId(),
      sessions: listDvrSessions(projectDir),
    });
  }

  if (pathname === "/api/dvr/attach" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const sid = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;
    collab.attachDvr(sid);
    return sendJson(res, 200, { activeSessionId: collab.getDvrSessionId() });
  }

  if (pathname === "/api/dvr/record" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const sid = String(body.sessionId ?? collab.getDvrSessionId() ?? "studio-live");
    const frame = recordDvrFrame(projectDir, sid, {
      kind: (body.kind as "edit" | "cursor" | "agent_step" | "checkpoint" | "mission" | "follow") ?? "checkpoint",
      actor: String(body.actor ?? "user"),
      relPath: typeof body.relPath === "string" ? body.relPath : undefined,
      line: typeof body.line === "number" ? body.line : undefined,
      col: typeof body.col === "number" ? body.col : undefined,
      content: typeof body.content === "string" ? body.content : undefined,
      summary: String(body.summary ?? "Recorded DVR checkpoint"),
      meta: typeof body.meta === "object" && body.meta ? (body.meta as Record<string, unknown>) : undefined,
    });
    return sendJson(res, 200, { sessionId: sid, frame });
  }

  if (pathname === "/api/dvr/scrub" && req.method === "GET") {
    const sid = urlObj.searchParams.get("sessionId") ?? "";
    const atParam = urlObj.searchParams.get("at");
    const at = atParam !== null ? Number(atParam) : undefined;
    return sendJson(res, 200, scrubDvrSession(projectDir, sid, at));
  }

  if (pathname === "/api/dvr/diff" && req.method === "GET") {
    const sid = urlObj.searchParams.get("sessionId") ?? "";
    const from = Number(urlObj.searchParams.get("from") ?? 0);
    const to = Number(urlObj.searchParams.get("to") ?? 0);
    const relPath = urlObj.searchParams.get("relPath") ?? "";
    return sendJson(res, 200, diffDvrFrames(projectDir, sid, from, to, relPath));
  }

  if (pathname === "/api/dvr/export" && req.method === "GET") {
    const sid = urlObj.searchParams.get("sessionId") ?? "";
    return sendJson(res, 200, { sessionId: sid, markdown: exportDvrMarkdown(projectDir, sid) });
  }

  if (pathname === "/api/git/review-diff" && req.method === "GET") {
    return sendJson(res, 200, reviewGitDiff({ rootDir: projectDir }));
  }

  if (pathname === "/api/mobile/pair" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const studioUrl = typeof body.studioUrl === "string" ? body.studioUrl : `http://${req.headers.host ?? "127.0.0.1:4310"}`;
    return sendJson(
      res,
      200,
      createMobilePairingToken({ studioUrl, secret: token })
    );
  }

  // --- Daath AI Ecosystem: Ayllu + Chaski + AI-Native-Protocol (ANP) + Idea-to-Project ---
  if (pathname === "/api/ecosystem/ayllu/discussions" && req.method === "GET") {
    return sendJson(res, 200, { discussions: listAylluDiscussions(projectDir) });
  }

  if (pathname === "/api/ecosystem/ayllu/discussions" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    if (typeof body.discussionId === "string") {
      return sendJson(
        res,
        200,
        postAylluMessage(projectDir, body.discussionId, {
          sender: String(body.sender ?? "user"),
          role: body.role as never,
          content: String(body.content ?? ""),
        })
      );
    }
    return sendJson(
      res,
      200,
      startAylluDiscussion(projectDir, {
        topic: String(body.topic ?? "Architecture Review"),
        openingMessage: typeof body.openingMessage === "string" ? body.openingMessage : undefined,
      })
    );
  }

  if (pathname === "/api/ecosystem/ayllu/memory" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    if (typeof body.query === "string") {
      return sendJson(res, 200, { facts: recallAylluFacts(projectDir, body.query) });
    }
    return sendJson(
      res,
      200,
      rememberAylluFact(projectDir, {
        key: String(body.key ?? "note"),
        value: String(body.value ?? ""),
        tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
      })
    );
  }

  if (pathname === "/api/ecosystem/ayllu/route" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, routeAylluWork(String(body.task ?? "")));
  }

  if (pathname === "/api/ecosystem/chaski/stats" && req.method === "GET") {
    return sendJson(res, 200, await getChaskiStats(projectDir));
  }

  if (pathname === "/api/ecosystem/chaski/upsert" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      chaskiUpsertDocument(projectDir, {
        id: typeof body.id === "string" ? body.id : undefined,
        collection: String(body.collection ?? "knowledge"),
        text: String(body.text ?? ""),
        metadata: typeof body.metadata === "object" && body.metadata ? (body.metadata as Record<string, unknown>) : {},
      })
    );
  }

  if (pathname === "/api/ecosystem/chaski/query" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      {
        hits: chaskiSemanticQuery(projectDir, {
          collection: typeof body.collection === "string" ? body.collection : undefined,
          query: String(body.query ?? ""),
          limit: typeof body.limit === "number" ? body.limit : 5,
        }),
      }
    );
  }

  if (pathname === "/api/ecosystem/anp/card" && req.method === "GET") {
    return sendJson(
      res,
      200,
      buildAnpAgentCard({
        projectName: path.basename(projectDir),
        baseUrl: `http://${req.headers.host ?? `127.0.0.1:${port}`}`,
      })
    );
  }

  if (pathname === "/api/ecosystem/anp/envelope" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    if (body.verify && body.envelope) {
      return sendJson(res, 200, verifyAnpEnvelope(body.envelope as never, token));
    }
    return sendJson(
      res,
      200,
      createAnpEnvelope({
        fromDid: String(body.fromDid ?? `did:aide:${path.basename(projectDir)}`),
        toDid: String(body.toDid ?? "did:aide:peer"),
        intent: String(body.intent ?? "task.delegate"),
        payload: typeof body.payload === "object" && body.payload ? (body.payload as Record<string, unknown>) : {},
        signingSecret: token,
      })
    );
  }

  if (pathname === "/api/ecosystem/idea-scaffold" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const target = typeof body.targetDir === "string" ? body.targetDir : path.join(projectDir, "generated-idea");
    return sendJson(
      res,
      200,
      scaffoldProjectFromIdea({
        idea: String(body.idea ?? "AI Agent Project"),
        targetDir: target,
        projectName: typeof body.projectName === "string" ? body.projectName : undefined,
      })
    );
  }

  if (pathname === "/api/ecosystem/ayllu/ops" && req.method === "GET") {
    return sendJson(res, 200, getAylluOpsSnapshot(projectDir));
  }

  if (pathname === "/api/ecosystem/ayllu/lease" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    try {
      if (body.kind === "transport" || body.kind === "heartbeat" || body.kind === "progress") {
        return sendJson(
          res,
          200,
          recordLeaseSignal(projectDir, {
            ticketId: String(body.ticketId ?? ""),
            owner: String(body.owner ?? ""),
            sessionId: String(body.sessionId ?? ""),
            kind: body.kind,
            lastCursor: typeof body.lastCursor === "string" ? body.lastCursor : undefined,
          })
        );
      }
      return sendJson(
        res,
        200,
        claimTicketLease(projectDir, {
          ticketId: String(body.ticketId ?? ""),
          owner: String(body.owner ?? ""),
          sessionId: String(body.sessionId ?? ""),
          leaseSeconds: typeof body.leaseSeconds === "number" ? body.leaseSeconds : undefined,
          worktree: typeof body.worktree === "string" ? body.worktree : undefined,
          candidateSha: typeof body.candidateSha === "string" ? body.candidateSha : undefined,
          lastCursor: typeof body.lastCursor === "string" ? body.lastCursor : undefined,
          pendingQuestion: typeof body.pendingQuestion === "string" ? body.pendingQuestion : undefined,
          responseDeadline: typeof body.responseDeadline === "string" ? body.responseDeadline : undefined,
        })
      );
    } catch (err) {
      const msg = (err as Error).message;
      return sendJson(res, msg.includes("already leased") ? 409 : 400, { error: msg });
    }
  }

  if (pathname === "/api/ecosystem/ayllu/handoff" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    try {
      return sendJson(
        res,
        200,
        handoffTicketLease(projectDir, {
          ticketId: String(body.ticketId ?? ""),
          fromOwner: String(body.fromOwner ?? ""),
          fromSessionId: String(body.fromSessionId ?? ""),
          toOwner: String(body.toOwner ?? ""),
          toSessionId: String(body.toSessionId ?? ""),
          nextAction: String(body.nextAction ?? ""),
          patchRef: typeof body.patchRef === "string" ? body.patchRef : undefined,
          testsSummary: typeof body.testsSummary === "string" ? body.testsSummary : undefined,
          acknowledged: Boolean(body.acknowledged),
        })
      );
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message });
    }
  }

  if (pathname === "/api/ecosystem/ayllu/review" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    try {
      return sendJson(
        res,
        200,
        recordCandidateReview(projectDir, {
          candidateSha: String(body.candidateSha ?? ""),
          reviewer: String(body.reviewer ?? ""),
          verdict: body.verdict as "approve" | "reject",
          note: typeof body.note === "string" ? body.note : undefined,
        })
      );
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message });
    }
  }

  return NOT_HANDLED;
}

import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { hasAnyRole, recordAuditEvent, type ActorContext } from "../lib/team-rbac.js";
import type { createPeopleTrackerService } from "../services/people-tracker.js";
import { SHARED_WORKSPACE_OID } from "../services/knowledge-brain.js";
import {
  getWorkspaceTelemetry,
  normalizeScopes,
  parseRetrievalIntent,
  queryUnifiedKnowledge,
  rerankKnowledgeHits,
} from "../services/super-knowledge.js";
import {
  executeSuperAction,
  isAdminApproverOnlyTool,
  streamSuperIntelligenceTurn,
  type SuperMessage,
  type SuperToolName,
} from "../services/super-intelligence.js";
import {
  clearPetCopilotThread,
  executePetProposedAction,
  getPetMorningDigest,
  loadPetCopilotThread,
  runPetCopilotTurn,
  type PetProposedActionKind,
} from "../services/pet-copilot.js";
import {
  compactLongTextForPrompt,
  extractDocumentText,
  ingestCompanyDocumentToKb,
} from "../lib/skills/ingest-document.js";

type InMemorySession = {
  id: string;
  owner_oid: string;
  title: string;
  scopes: string[];
  messages: SuperMessage[];
  status: "idle" | "running";
  visibility: "team" | "private";
  created_at: string;
  updated_at: string;
};

type InMemoryAction = {
  id: string;
  session_id: string;
  owner_oid: string;
  tool: SuperToolName;
  args: Record<string, unknown>;
  reason: string;
  status: "pending" | "executing" | "succeeded" | "failed" | "rejected";
  result: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
};

const memSessions = new Map<string, InMemorySession>();
const memActions = new Map<string, InMemoryAction>();

async function loadSessionAndActions(pool: Pool | undefined, ownerOid: string, sessionId: string) {
  if (!pool) {
    const s = memSessions.get(sessionId);
    if (!s || (s.owner_oid !== ownerOid && s.visibility !== "team")) return null;
    const actions = Array.from(memActions.values())
      .filter((a) => a.session_id === sessionId)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return { session: s, actions };
  }

  const sRes = await pool.query(
    `SELECT s.id, s.owner_oid, s.title, s.scopes, s.messages, s.status,
            COALESCE(s.visibility, 'team') AS visibility,
            COALESCE(NULLIF(u.display_name, ''), u.email, s.owner_oid) AS owner_name,
            s.created_at, s.updated_at
       FROM super_intel_sessions s
       LEFT JOIN app_users u ON u.entra_oid = s.owner_oid
      WHERE s.id = $1::uuid AND (s.owner_oid = $2 OR COALESCE(s.visibility, 'team') = 'team')`,
    [sessionId, ownerOid],
  );
  if (!sRes.rowCount) return null;
  const aRes = await pool.query(
    `SELECT id, session_id, owner_oid, tool, args, reason, status, result, created_at, updated_at
       FROM super_intel_actions WHERE session_id = $1::uuid ORDER BY created_at DESC LIMIT 40`,
    [sessionId],
  );
  return { session: sRes.rows[0], actions: aRes.rows };
}

function sendSseEvent(response: ServerResponse, event: string, data: unknown) {
  if (response.writableEnded || response.destroyed) return;
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function handleSuperIntelligence(input: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  actor?: ActorContext;
  pool: Pool | undefined;
  boss: PgBoss | undefined;
  peopleTracker?: () => ReturnType<typeof createPeopleTrackerService>;
}): Promise<boolean> {
  const { request, response, url, ownerOid, actor, pool, boss, peopleTracker } = input;
  const path = url.pathname;
  if (!path.startsWith("/api/super-intelligence/")) return false;
  const method = request.method ?? "GET";

  // 0. Global Draggable Pet Copilot endpoints
  if (method === "GET" && path === "/api/super-intelligence/pet/digest") {
    const digest = await getPetMorningDigest(pool, ownerOid);
    sendJson(response, 200, { digest });
    return true;
  }

  if (method === "GET" && path === "/api/super-intelligence/pet/thread") {
    const messages = await loadPetCopilotThread(pool, ownerOid);
    sendJson(response, 200, { messages });
    return true;
  }

  if (method === "DELETE" && path === "/api/super-intelligence/pet/thread") {
    await clearPetCopilotThread(pool, ownerOid);
    sendJson(response, 200, { ok: true });
    return true;
  }

  if (method === "POST" && path === "/api/super-intelligence/pet/turn") {
    const rawBody = await readJson(request).catch(() => ({}));
    const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? (rawBody as Record<string, unknown>) : {};
    const message = typeof body.message === "string" ? body.message : "";
    const currentPath = typeof body.currentPath === "string" ? body.currentPath : "/";
    const useWebSearch = Boolean(body.useWebSearch);
    const rawEc =
      body.entityContext && typeof body.entityContext === "object" && !Array.isArray(body.entityContext)
        ? (body.entityContext as Record<string, unknown>)
        : null;
    const entityContext = rawEc
      ? {
          scope: typeof rawEc.scope === "string" ? rawEc.scope.slice(0, 40) : undefined,
          entityId: typeof rawEc.entityId === "string" ? rawEc.entityId.slice(0, 120) : undefined,
          title: typeof rawEc.title === "string" ? rawEc.title.slice(0, 300) : undefined,
          subtitle: typeof rawEc.subtitle === "string" ? rawEc.subtitle.slice(0, 300) : undefined,
        }
      : null;
    const result = await runPetCopilotTurn({
      pool,
      actor: actor ?? { oid: ownerOid, name: "Member", email: "", department: "GTM", roles: ["member"] },
      message,
      currentPath,
      useWebSearch,
      entityContext,
    });
    sendJson(response, 200, result);
    return true;
  }

  if (method === "POST" && path === "/api/super-intelligence/pet/execute") {
    const rawBody = await readJson(request).catch(() => ({}));
    const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? (rawBody as Record<string, unknown>) : {};
    const kind = typeof body.kind === "string" ? (body.kind as PetProposedActionKind) : null;
    const allowedKinds = new Set<PetProposedActionKind>([
      "claim_outreach_lock",
      "create_personal_followup",
      "create_personal_todo",
      "create_personal_note",
      "add_to_collection",
      "save_workspace_item",
      "open_studio_draft",
    ]);
    if (!kind || !allowedKinds.has(kind)) {
      throw new ApiError(400, "Invalid Pet action kind.");
    }
    const args =
      body.args && typeof body.args === "object" && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};
    const execOut = await executePetProposedAction({
      pool,
      boss,
      actor: actor ?? { oid: ownerOid, name: "Member", email: "", department: "GTM", roles: ["member"] },
      kind,
      args,
    });
    sendJson(response, 200, execOut);
    return true;
  }

  // 1. GET /api/super-intelligence/telemetry
  if (method === "GET" && path === "/api/super-intelligence/telemetry") {
    const telemetry = await getWorkspaceTelemetry(pool, ownerOid);
    const recentKnowledge = await queryUnifiedKnowledge(pool, ownerOid, "", {
      limit: 12,
      maxSnippetChars: 240,
    });
    sendJson(response, 200, { telemetry, recentKnowledge });
    return true;
  }

  // 2. GET /api/super-intelligence/search?q=...&scopes=...
  if (method === "GET" && path === "/api/super-intelligence/search") {
    const q = url.searchParams.get("q")?.trim() ?? "";
    const rawScopes = url.searchParams.get("scopes")?.split(",").map((s) => s.trim()).filter(Boolean);
    const scopes = normalizeScopes(rawScopes);
    const intent = parseRetrievalIntent(q, scopes);
    const rawHits = await queryUnifiedKnowledge(pool, ownerOid, q, {
      scopes,
      limit: 24,
      maxSnippetChars: 480,
      incidentDays: intent.dateWindowDays,
      savedOnly: intent.savedOnly,
      entityNeedles: intent.entityNeedles,
      countryCodes: intent.countryCodes,
      severityFocus: intent.severityFocus,
    });
    const hits = q
      ? rerankKnowledgeHits(q, rawHits, q, 18, intent.entityNeedles)
      : rawHits.slice(0, 18);
    sendJson(response, 200, { hits, scopes });
    return true;
  }

  // 3. GET /api/super-intelligence/sessions
  if (method === "GET" && path === "/api/super-intelligence/sessions") {
    if (!pool) {
      const sessions = Array.from(memSessions.values())
        .filter((s) => s.owner_oid === ownerOid || s.visibility === "team")
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
        .map(({ id, owner_oid, title, scopes, status, visibility, updated_at, created_at, messages }) => ({
          id,
          owner_oid,
          owner_name: actor?.name || "Member",
          title,
          scopes,
          status,
          visibility,
          messageCount: messages.length,
          updated_at,
          created_at,
        }));
      sendJson(response, 200, { sessions });
      return true;
    }
    const res = await pool.query(
      `SELECT s.id, s.owner_oid, s.title, s.scopes, s.status, COALESCE(s.visibility, 'team') AS visibility,
              COALESCE(NULLIF(u.display_name, ''), u.email, s.owner_oid) AS owner_name,
              jsonb_array_length(s.messages)::int AS "messageCount", s.created_at, s.updated_at
         FROM super_intel_sessions s
         LEFT JOIN app_users u ON u.entra_oid = s.owner_oid
        WHERE s.owner_oid = $1 OR COALESCE(s.visibility, 'team') = 'team'
        ORDER BY s.updated_at DESC LIMIT 50`,
      [ownerOid],
    );
    sendJson(response, 200, { sessions: res.rows });
    return true;
  }

  // 4. POST /api/super-intelligence/sessions
  if (method === "POST" && path === "/api/super-intelligence/sessions") {
    const body: any = await readJson(request);
    const id = randomUUID();
    const title = typeof body?.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 140)
      : "Super Intelligence Session";
    const visibility = body?.visibility === "team" ? "team" : "private";
    const scopes = Array.isArray(body?.scopes) && body.scopes.length
      ? normalizeScopes(body.scopes.filter((s: unknown) => typeof s === "string"))
      : ["all"];
    const now = new Date().toISOString();

    if (!pool) {
      const session: InMemorySession = {
        id,
        owner_oid: ownerOid,
        title,
        scopes,
        messages: [],
        status: "idle",
        visibility,
        created_at: now,
        updated_at: now,
      };
      memSessions.set(id, session);
      sendJson(response, 201, { session });
      return true;
    }

    const res = await pool.query(
      `INSERT INTO super_intel_sessions (id, owner_oid, title, scopes, messages, status, visibility)
       VALUES ($1::uuid, $2, $3, $4::text[], '[]'::jsonb, 'idle', $5)
       RETURNING id, owner_oid, title, scopes, messages, status, visibility, created_at, updated_at`,
      [id, ownerOid, title, scopes, visibility],
    );
    sendJson(response, 201, { session: res.rows[0] });
    return true;
  }

  // 5. GET, PATCH & DELETE /api/super-intelligence/sessions/:id
  const sessionMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})$/i);
  if (sessionMatch && method === "GET") {
    const found = await loadSessionAndActions(pool, ownerOid, sessionMatch[1]);
    if (!found) throw new ApiError(404, "Super Intelligence session not found.");
    sendJson(response, 200, found);
    return true;
  }
  if (sessionMatch && method === "PATCH") {
    const body: any = await readJson(request);
    const sessionId = sessionMatch[1];
    const nextTitle = typeof body?.title === "string" && body.title.trim() ? body.title.trim().slice(0, 140) : null;
    const nextVis = body?.visibility === "team" || body?.visibility === "private" ? body.visibility : null;
    const nextScopes = Array.isArray(body?.scopes) && body.scopes.length
      ? normalizeScopes(body.scopes.filter((s: unknown) => typeof s === "string"))
      : null;

    if (!pool) {
      const s = memSessions.get(sessionId);
      if (!s || (s.owner_oid !== ownerOid && !hasAnyRole(actor ?? { roles: [] }, ["admin"]))) {
        throw new ApiError(404, "Session not found.");
      }
      if (nextTitle) s.title = nextTitle;
      if (nextVis) s.visibility = nextVis;
      if (nextScopes) s.scopes = nextScopes;
      s.updated_at = new Date().toISOString();
      sendJson(response, 200, { session: s });
      return true;
    }

    const isAdmin = Boolean(actor && hasAnyRole(actor, ["admin"]));
    const upd = await pool.query(
      `UPDATE super_intel_sessions
          SET title = COALESCE($3, title),
              visibility = COALESCE($4, visibility),
              scopes = COALESCE($5::text[], scopes),
              updated_at = NOW()
        WHERE id = $1::uuid AND ($6::boolean OR owner_oid = $2)
        RETURNING id, owner_oid, title, scopes, messages, status, visibility, created_at, updated_at`,
      [sessionId, ownerOid, nextTitle, nextVis, nextScopes, isAdmin],
    );
    if (!upd.rowCount) throw new ApiError(404, "Session not found or permission denied.");
    sendJson(response, 200, { session: upd.rows[0] });
    return true;
  }
  if (sessionMatch && method === "DELETE") {
    if (!pool) {
      const s = memSessions.get(sessionMatch[1]);
      if (!s || (s.owner_oid !== ownerOid && !hasAnyRole(actor ?? { roles: [] }, ["admin"]))) {
        throw new ApiError(404, "Session not found.");
      }
      memSessions.delete(sessionMatch[1]);
      for (const [aid, act] of memActions.entries()) {
        if (act.session_id === sessionMatch[1]) memActions.delete(aid);
      }
      sendJson(response, 200, { ok: true });
      return true;
    }
    const isAdmin = Boolean(actor && hasAnyRole(actor, ["admin"]));
    const del = await pool.query(
      `DELETE FROM super_intel_sessions WHERE id = $1::uuid AND ($3::boolean OR owner_oid = $2)`,
      [sessionMatch[1], ownerOid, isAdmin],
    );
    if (!del.rowCount) throw new ApiError(404, "Session not found.");
    sendJson(response, 200, { ok: true });
    return true;
  }

  // 6. POST /api/super-intelligence/sessions/:id/messages (and /messages/stream SSE)
  const msgMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})\/messages(\/stream)?$/i);
  if (msgMatch && method === "POST") {
    const sessionId = msgMatch[1];
    const isStream = Boolean(msgMatch[2]);
    const body: any = await readJson(request, 8_000_000);
    const rawText = typeof body?.text === "string" ? body.text.trim() : "";
    const rawAttachments: any[] = Array.isArray(body?.attachments) ? body.attachments.slice(0, 6) : [];
    const extractedDocs = rawAttachments.map((att) =>
      extractDocumentText({
        name: typeof att?.name === "string" ? att.name : "document.txt",
        mimeType: typeof att?.mimeType === "string" ? att.mimeType : undefined,
        contentBase64: typeof att?.contentBase64 === "string" ? att.contentBase64 : undefined,
        textContent: typeof att?.textContent === "string" ? att.textContent : undefined,
      }),
    );

    if ((!rawText && extractedDocs.length === 0) || rawText.length > 500_000) {
      throw new ApiError(400, "Enter a message or attach a readable file (up to 500,000 characters).");
    }

    const loaded = await loadSessionAndActions(pool, ownerOid, sessionId);
    if (!loaded) throw new ApiError(404, "Super Intelligence session not found.");

    const isTeamSession = loaded.session.visibility === "team";
    const kbOwnerOid = isTeamSession ? SHARED_WORKSPACE_OID : ownerOid;

    const indexedSummaries: string[] = [];
    for (const doc of extractedDocs) {
      const idx = await ingestCompanyDocumentToKb(pool, kbOwnerOid, {
        title: doc.fileName,
        fileName: doc.fileName,
        rawText: doc.text,
        claimType: "positioning",
      });
      indexedSummaries.push(
        `[Attached File Saved to MeshDefend KB: ${doc.fileName} (${idx.charCount.toLocaleString()} chars, ${idx.chunksIndexed} chunks)]\n${compactLongTextForPrompt(doc.text, 1600)}`,
      );
    }

    if (rawText.length > 4000 && /meshdefend|product|company|architecture|cleanroom|save|memory|knowledge/i.test(rawText)) {
      await ingestCompanyDocumentToKb(pool, kbOwnerOid, {
        title: `Super Intel Pasted Context (${new Date().toISOString().slice(0, 10)})`,
        rawText,
        claimType: "positioning",
      }).catch(() => {});
    }

    const displayMessage = [
      rawText,
      ...extractedDocs.map((d) => `📎 Attached: ${d.fileName} (${d.charCount.toLocaleString()} chars indexed to MeshDefend KB)`),
    ]
      .filter(Boolean)
      .join("\n\n");

    const llmInputText = [
      rawText ? compactLongTextForPrompt(rawText, 3000) : "Analyze and confirm the attached MeshDefend document(s) indexed below.",
      ...indexedSummaries,
    ]
      .filter(Boolean)
      .join("\n\n");

    const scopes = Array.isArray(body?.scopes)
      ? body.scopes.filter((s: unknown) => typeof s === "string")
      : undefined;
    const pageContext = body?.pageContext && typeof body.pageContext === "object"
      ? {
          pathname: typeof body.pageContext.pathname === "string" ? body.pageContext.pathname : undefined,
        }
      : undefined;

    const existingMessages: SuperMessage[] = Array.isArray(loaded.session.messages)
      ? loaded.session.messages
      : [];

    const userMsg: SuperMessage = {
      id: randomUUID(),
      role: "user",
      content: displayMessage,
      authorOid: ownerOid,
      authorName: actor?.name || "Team Member",
      createdAt: new Date().toISOString(),
    };

    if (isStream) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      response.flushHeaders?.();
      sendSseEvent(response, "status", { message: "Connected to Super Intelligence..." });
    }

    let result;
    try {
      result = await streamSuperIntelligenceTurn(
        {
          pool,
          ownerOid,
          userMessage: llmInputText,
          history: existingMessages,
          scopes: scopes ?? loaded.session.scopes,
          pageContext,
        },
        isStream
          ? {
              onStatus: (message) => sendSseEvent(response, "status", { message }),
              onSources: (sources, telemetry) => sendSseEvent(response, "sources", { sources, telemetry }),
              onDelta: (chunk) => sendSseEvent(response, "delta", { text: chunk }),
            }
          : undefined,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Super Intelligence request failed.";
      const status = /413|429|ITPM|OTPM|rate[_\s-]*limit|quota/i.test(msg) ? 429 : 503;
      if (isStream) {
        sendSseEvent(response, "error", { error: msg, status });
        response.end();
        return true;
      }
      throw new ApiError(status, msg);
    }

    const assistantMsg: SuperMessage = {
      id: randomUUID(),
      role: "assistant",
      content: result.answer,
      model: result.model,
      ragMode: result.ragMode,
      latencyMs: result.latencyMs,
      citations: result.citations,
      retrievedSources: result.retrievedSources,
      createdAt: new Date().toISOString(),
    };

    const nextMessages = [...existingMessages, userMsg, assistantMsg];
    const nextTitle = existingMessages.length === 0
      ? displayMessage.replace(/\s+/g, " ").slice(0, 68)
      : loaded.session.title;
    const nextScopes = scopes?.length ? normalizeScopes(scopes) : loaded.session.scopes;

    if (!pool) {
      const mem = memSessions.get(sessionId)!;
      mem.messages = nextMessages;
      mem.title = nextTitle;
      mem.scopes = nextScopes;
      mem.updated_at = new Date().toISOString();

      for (const act of result.proposedActions) {
        const aid = randomUUID();
        const now = new Date().toISOString();
        memActions.set(aid, {
          id: aid,
          session_id: sessionId,
          owner_oid: ownerOid,
          tool: act.tool,
          args: { _actionTitle: act.title, ...act.args },
          reason: act.reason,
          status: "pending",
          result: null,
          created_at: now,
          updated_at: now,
        });
      }
      const updated = await loadSessionAndActions(undefined, ownerOid, sessionId);
      const payload = { ...updated, telemetry: result.telemetry };
      if (isStream) {
        sendSseEvent(response, "done", payload);
        response.end();
      } else {
        sendJson(response, 200, payload);
      }
      return true;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE super_intel_sessions
            SET title = $3, scopes = $4::text[], messages = $5::jsonb, status = 'idle', updated_at = NOW()
          WHERE id = $1::uuid AND (owner_oid = $2 OR COALESCE(visibility, 'team') = 'team')`,
        [sessionId, ownerOid, nextTitle, nextScopes, JSON.stringify(nextMessages)],
      );
      for (const act of result.proposedActions) {
        await client.query(
          `INSERT INTO super_intel_actions (id, session_id, owner_oid, tool, args, reason, status)
           VALUES ($1::uuid, $2::uuid, $3, $4, $5::jsonb, $6, 'pending')`,
          [randomUUID(), sessionId, ownerOid, act.tool, JSON.stringify({ _actionTitle: act.title, ...act.args }), act.reason],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (isStream) {
        sendSseEvent(response, "error", { error: err instanceof Error ? err.message : "Failed to save response." });
        response.end();
        return true;
      }
      throw err;
    } finally {
      client.release();
    }

    const updated = await loadSessionAndActions(pool, ownerOid, sessionId);
    const payload = { ...updated, telemetry: result.telemetry };
    if (isStream) {
      sendSseEvent(response, "done", payload);
      response.end();
    } else {
      sendJson(response, 200, payload);
    }
    return true;
  }

  // 7. POST /api/super-intelligence/sessions/:id/actions (Role-aware + editable args + atomic lock)
  const actMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})\/actions$/i);
  if (actMatch && method === "POST") {
    const sessionId = actMatch[1];
    const body: any = await readJson(request);
    const actionId = typeof body?.actionId === "string" ? body.actionId.trim() : "";
    const decision = body?.decision === "reject" ? "reject" : body?.decision === "approve" ? "approve" : "";
    const editedArgs = body?.editedArgs && typeof body.editedArgs === "object" && !Array.isArray(body.editedArgs)
      ? (body.editedArgs as Record<string, unknown>)
      : null;

    if (!actionId || !decision) {
      throw new ApiError(400, "Provide actionId and decision (approve or reject).");
    }

    const isPrivileged = Boolean(actor && hasAnyRole(actor, ["admin", "approver"]));

    if (!pool) {
      const act = memActions.get(actionId);
      const sess = memSessions.get(sessionId);
      if (!act || act.session_id !== sessionId || !sess) {
        throw new ApiError(404, "Action not found.");
      }
      const canAct = act.owner_oid === ownerOid || sess.owner_oid === ownerOid || (sess.visibility === "team" && isPrivileged);
      if (!canAct) throw new ApiError(403, "Permission denied for this session action.");
      if (act.status !== "pending") throw new ApiError(409, "This action has already been processed.");

      if (decision === "reject") {
        act.status = "rejected";
        act.updated_at = new Date().toISOString();
      } else {
        if (actor && isAdminApproverOnlyTool(act.tool) && !isPrivileged) {
          throw new ApiError(403, "Only Admins or Approvers can execute Shared Brand Brain or sync actions.");
        }
        act.status = "executing";
        try {
          const cleanMemArgs = { ...(act.args || {}), ...(editedArgs || {}) };
          delete cleanMemArgs._actionTitle;
          const execRes = await executeSuperAction({
            pool: undefined,
            boss: undefined,
            ownerOid,
            tool: act.tool,
            args: cleanMemArgs,
            peopleTracker,
          });
          act.status = "succeeded";
          act.result = execRes;
        } catch (err) {
          act.status = "failed";
          act.result = { error: err instanceof Error ? err.message : "Execution failed" };
        }
        act.updated_at = new Date().toISOString();
      }
      const updated = await loadSessionAndActions(undefined, ownerOid, sessionId);
      sendJson(response, 200, { action: act, ...updated });
      return true;
    }

    const existingRes = await pool.query<{
      id: string;
      tool: SuperToolName;
      owner_oid: string;
      status: string;
      args: Record<string, unknown>;
      session_owner: string;
      visibility: string;
    }>(
      `SELECT a.id, a.tool, a.owner_oid, a.status, a.args,
              s.owner_oid AS session_owner, COALESCE(s.visibility, 'team') AS visibility
         FROM super_intel_actions a
         JOIN super_intel_sessions s ON s.id = a.session_id
        WHERE a.id = $1::uuid AND a.session_id = $2::uuid
        LIMIT 1`,
      [actionId, sessionId],
    );
    const meta = existingRes.rows[0];
    if (!meta) throw new ApiError(404, "Action not found.");
    const canAct = meta.owner_oid === ownerOid || meta.session_owner === ownerOid || (meta.visibility === "team" && isPrivileged);
    if (!canAct) throw new ApiError(403, "Permission denied for this session action.");
    if (meta.status !== "pending") throw new ApiError(409, "Action is missing or was already processed.");

    if (decision === "reject") {
      const rej = await pool.query(
        `UPDATE super_intel_actions SET status = 'rejected', updated_at = NOW()
          WHERE id = $1::uuid AND session_id = $2::uuid AND status = 'pending'
          RETURNING *`,
        [actionId, sessionId],
      );
      const updated = await loadSessionAndActions(pool, ownerOid, sessionId);
      sendJson(response, 200, { action: rej.rows[0], ...updated });
      return true;
    }

    if (actor && isAdminApproverOnlyTool(meta.tool) && !isPrivileged) {
      throw new ApiError(403, "Only Admins or Approvers can execute Shared Brand Brain or global sync actions.");
    }

    // Atomic state transition pending -> executing prevents duplicate runs
    const locked = await pool.query(
      `UPDATE super_intel_actions SET status = 'executing', updated_at = NOW()
        WHERE id = $1::uuid AND session_id = $2::uuid AND status = 'pending'
        RETURNING *`,
      [actionId, sessionId],
    );
    if (!locked.rowCount) {
      throw new ApiError(409, "Action is missing or has already executed.");
    }
    const row = locked.rows[0];
    const cleanArgs = { ...(row.args || {}), ...(editedArgs || {}) };
    delete cleanArgs._actionTitle;

    let finalRow;
    try {
      const execRes = await executeSuperAction({
        pool,
        boss,
        ownerOid,
        tool: row.tool as SuperToolName,
        args: cleanArgs,
        peopleTracker,
      });
      const okRes = await pool.query(
        `UPDATE super_intel_actions SET status = 'succeeded', args = $3::jsonb, result = $2::jsonb, updated_at = NOW()
          WHERE id = $1::uuid RETURNING *`,
        [actionId, JSON.stringify(execRes), JSON.stringify({ ...(row.args || {}), ...cleanArgs })],
      );
      finalRow = okRes.rows[0];
      await recordAuditEvent(pool, {
        actorOid: ownerOid,
        action: `super_intel.${row.tool}`,
        entityType: "super_intel_action",
        entityId: actionId,
        details: { sessionId, tool: row.tool, summary: execRes.summary, actorName: actor?.name },
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Action execution failed.";
      const failRes = await pool.query(
        `UPDATE super_intel_actions SET status = 'failed', result = $2::jsonb, updated_at = NOW()
          WHERE id = $1::uuid RETURNING *`,
        [actionId, JSON.stringify({ error: errMsg })],
      );
      finalRow = failRes.rows[0];
    }

    const updated = await loadSessionAndActions(pool, ownerOid, sessionId);
    sendJson(response, 200, { action: finalRow, ...updated });
    return true;
  }

  return false;
}

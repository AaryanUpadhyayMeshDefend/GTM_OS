import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { ApiError, readJson, sendJson } from "../http/json.js";
import type { createPeopleTrackerService } from "../services/people-tracker.js";
import {
  getWorkspaceTelemetry,
  normalizeScopes,
  queryUnifiedKnowledge,
} from "../services/super-knowledge.js";
import {
  executeSuperAction,
  runSuperIntelligenceTurn,
  type SuperMessage,
  type SuperToolName,
} from "../services/super-intelligence.js";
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
    `SELECT id, owner_oid, title, scopes, messages, status, COALESCE(visibility, 'team') AS visibility, created_at, updated_at
       FROM super_intel_sessions WHERE id = $1::uuid AND (owner_oid = $2 OR COALESCE(visibility, 'team') = 'team')`,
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

export async function handleSuperIntelligence(input: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  pool: Pool | undefined;
  boss: PgBoss | undefined;
  peopleTracker?: () => ReturnType<typeof createPeopleTrackerService>;
}): Promise<boolean> {
  const { request, response, url, ownerOid, pool, boss, peopleTracker } = input;
  const path = url.pathname;
  if (!path.startsWith("/api/super-intelligence/")) return false;
  const method = request.method ?? "GET";

  // 1. GET /api/super-intelligence/telemetry
  if (method === "GET" && path === "/api/super-intelligence/telemetry") {
    const telemetry = await getWorkspaceTelemetry(pool, ownerOid);
    const recentKnowledge = await queryUnifiedKnowledge(pool, ownerOid, "", {
      limit: 10,
      maxSnippetChars: 220,
    });
    sendJson(response, 200, { telemetry, recentKnowledge });
    return true;
  }

  // 2. GET /api/super-intelligence/search?q=...&scopes=...
  if (method === "GET" && path === "/api/super-intelligence/search") {
    const q = url.searchParams.get("q")?.trim() ?? "";
    const rawScopes = url.searchParams.get("scopes")?.split(",").map((s) => s.trim()).filter(Boolean);
    const scopes = normalizeScopes(rawScopes);
    const hits = await queryUnifiedKnowledge(pool, ownerOid, q, {
      scopes,
      limit: 15,
      maxSnippetChars: 420,
    });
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
        WHERE s.owner_oid = $1 OR s.visibility = 'team'
        ORDER BY s.updated_at DESC LIMIT 40`,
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

  // 5. GET & DELETE /api/super-intelligence/sessions/:id
  const sessionMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})$/i);
  if (sessionMatch && method === "GET") {
    const found = await loadSessionAndActions(pool, ownerOid, sessionMatch[1]);
    if (!found) throw new ApiError(404, "Super Intelligence session not found.");
    sendJson(response, 200, found);
    return true;
  }
  if (sessionMatch && method === "DELETE") {
    if (!pool) {
      const s = memSessions.get(sessionMatch[1]);
      if (!s || s.owner_oid !== ownerOid) throw new ApiError(404, "Session not found.");
      memSessions.delete(sessionMatch[1]);
      for (const [aid, act] of memActions.entries()) {
        if (act.session_id === sessionMatch[1]) memActions.delete(aid);
      }
      sendJson(response, 200, { ok: true });
      return true;
    }
    const del = await pool.query(
      `DELETE FROM super_intel_sessions WHERE id = $1::uuid AND owner_oid = $2`,
      [sessionMatch[1], ownerOid],
    );
    if (!del.rowCount) throw new ApiError(404, "Session not found.");
    sendJson(response, 200, { ok: true });
    return true;
  }

  // 6. POST /api/super-intelligence/sessions/:id/messages
  const msgMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})\/messages$/i);
  if (msgMatch && method === "POST") {
    const sessionId = msgMatch[1];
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

    const indexedSummaries: string[] = [];
    for (const doc of extractedDocs) {
      const idx = await ingestCompanyDocumentToKb(pool, ownerOid, {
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
      await ingestCompanyDocumentToKb(pool, ownerOid, {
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

    const text = displayMessage;
    const scopes = Array.isArray(body?.scopes)
      ? body.scopes.filter((s: unknown) => typeof s === "string")
      : undefined;
    const pageContext = body?.pageContext && typeof body.pageContext === "object"
      ? {
          pathname: typeof body.pageContext.pathname === "string" ? body.pageContext.pathname : undefined,
        }
      : undefined;

    const loaded = await loadSessionAndActions(pool, ownerOid, sessionId);
    if (!loaded) throw new ApiError(404, "Super Intelligence session not found.");

    const existingMessages: SuperMessage[] = Array.isArray(loaded.session.messages)
      ? loaded.session.messages
      : [];

    const userMsg: SuperMessage = {
      id: randomUUID(),
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };

    let result;
    try {
      result = await runSuperIntelligenceTurn({
        pool,
        ownerOid,
        userMessage: llmInputText,
        history: existingMessages,
        scopes: scopes ?? loaded.session.scopes,
        pageContext,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Super Intelligence request failed.";
      const status = /413|429|ITPM|OTPM|rate[_\s-]*limit|quota/i.test(msg) ? 429 : 503;
      throw new ApiError(status, msg);
    }

    const assistantMsg: SuperMessage = {
      id: randomUUID(),
      role: "assistant",
      content: result.answer,
      model: result.model,
      citations: result.citations,
      createdAt: new Date().toISOString(),
    };

    const nextMessages = [...existingMessages, userMsg, assistantMsg];
    const nextTitle = existingMessages.length === 0
      ? text.replace(/\s+/g, " ").slice(0, 68)
      : loaded.session.title;
    const nextScopes = scopes?.length ? scopes : loaded.session.scopes;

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
      sendJson(response, 200, { ...updated, telemetry: result.telemetry });
      return true;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE super_intel_sessions
            SET title = $3, scopes = $4::text[], messages = $5::jsonb, status = 'idle', updated_at = NOW()
          WHERE id = $1::uuid AND owner_oid = $2`,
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
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }

    const updated = await loadSessionAndActions(pool, ownerOid, sessionId);
    sendJson(response, 200, { ...updated, telemetry: result.telemetry });
    return true;
  }

  // 7. POST /api/super-intelligence/sessions/:id/actions (Transactional state lock prevents double execution)
  const actMatch = path.match(/^\/api\/super-intelligence\/sessions\/([0-9a-f-]{36})\/actions$/i);
  if (actMatch && method === "POST") {
    const sessionId = actMatch[1];
    const body: any = await readJson(request);
    const actionId = typeof body?.actionId === "string" ? body.actionId.trim() : "";
    const decision = body?.decision === "reject" ? "reject" : body?.decision === "approve" ? "approve" : "";
    if (!actionId || !decision) {
      throw new ApiError(400, "Provide actionId and decision (approve or reject).");
    }

    if (!pool) {
      const act = memActions.get(actionId);
      if (!act || act.session_id !== sessionId || act.owner_oid !== ownerOid) {
        throw new ApiError(404, "Action not found.");
      }
      if (act.status !== "pending") {
        throw new ApiError(409, "This action has already been processed.");
      }
      if (decision === "reject") {
        act.status = "rejected";
        act.updated_at = new Date().toISOString();
      } else {
        act.status = "executing";
        try {
          const cleanMemArgs = { ...(act.args || {}) };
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

    if (decision === "reject") {
      const rej = await pool.query(
        `UPDATE super_intel_actions SET status = 'rejected', updated_at = NOW()
          WHERE id = $1::uuid AND session_id = $2::uuid AND owner_oid = $3 AND status = 'pending'
          RETURNING *`,
        [actionId, sessionId, ownerOid],
      );
      if (!rej.rowCount) throw new ApiError(409, "Action is missing or was already processed.");
      const updated = await loadSessionAndActions(pool, ownerOid, sessionId);
      sendJson(response, 200, { action: rej.rows[0], ...updated });
      return true;
    }

    // Atomic state transition pending -> executing prevents race / double-click duplicates
    const locked = await pool.query(
      `UPDATE super_intel_actions SET status = 'executing', updated_at = NOW()
        WHERE id = $1::uuid AND session_id = $2::uuid AND owner_oid = $3 AND status = 'pending'
        RETURNING *`,
      [actionId, sessionId, ownerOid],
    );
    if (!locked.rowCount) {
      throw new ApiError(409, "Action is missing or has already executed.");
    }
    const row = locked.rows[0];
    const cleanArgs = { ...(row.args || {}) };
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
        `UPDATE super_intel_actions SET status = 'succeeded', result = $2::jsonb, updated_at = NOW()
          WHERE id = $1::uuid RETURNING *`,
        [actionId, JSON.stringify(execRes)],
      );
      finalRow = okRes.rows[0];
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

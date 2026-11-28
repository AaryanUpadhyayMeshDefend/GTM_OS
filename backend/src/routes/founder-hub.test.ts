import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { handleFounderHub } from "./founder-hub.js";
import { ApiError } from "../http/json.js";
import { chatWithLinkedInAssistant } from "../services/post-assistant.js";

function mockRequest(method: string, path: string, body?: unknown) {
  const stream = Readable.from(body !== undefined ? [Buffer.from(JSON.stringify(body))] : []) as any;
  stream.method = method;
  stream.url = path;
  stream.headers = { host: "127.0.0.1:4100" };
  return stream;
}

function mockResponse() {
  const res = new EventEmitter() as any;
  res.statusCode = 200;
  res.headers = {};
  res.body = "";
  res.setHeader = (key: string, value: string) => {
    res.headers[key.toLowerCase()] = value;
  };
  res.getHeader = (key: string) => res.headers[key.toLowerCase()];
  res.writeHead = (code: number, headers?: Record<string, string>) => {
    res.statusCode = code;
    if (headers) Object.assign(res.headers, headers);
    return res;
  };
  res.end = (chunk?: any) => {
    if (chunk) res.body += chunk.toString();
    res.emit("finish");
  };
  return res;
}

test("POST /api/founder-hub/manual-drafts creates and updates manual drafts with owner scoping", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const fakePool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("INSERT INTO generated_drafts")) {
        return {
          rowCount: 1,
          rows: [
            {
              id: params[0],
              run_id: params[1],
              user_prompt: params[7],
              edited_text: params[2],
              draft_text: params[2],
              status: params[3],
              use_as_style: params[8],
              author_profile_id: params[9],
              source_urns: params[5],
              source_urls: params[6],
              created_at: new Date("2026-11-25T10:00:00Z"),
              approved_at: null,
            },
          ],
        };
      }
      if (sql.includes("UPDATE generated_drafts")) {
        if (params[0] === "00000000-0000-4000-8000-000000000404") {
          return { rowCount: 0, rows: [] };
        }
        return {
          rowCount: 1,
          rows: [
            {
              id: params[0],
              run_id: "11111111-1111-4111-8111-111111111111",
              user_prompt: params[3],
              edited_text: params[2],
              draft_text: params[2],
              status: params[4],
              use_as_style: params[5],
              author_profile_id: params[6],
              source_urns: params[8],
              source_urls: params[9],
              created_at: new Date("2026-11-25T10:00:00Z"),
              approved_at: params[4] === "approved" ? new Date("2026-11-25T10:05:00Z") : null,
            },
          ],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  } as any;

  // Create new manual draft
  const createRes = mockResponse();
  await handleFounderHub(
    mockRequest("POST", "/api/founder-hub/manual-drafts", {
      title: "Cleanroom recovery check",
      text: "Backup immutability is necessary, not sufficient. Test cleanroom recovery before cutting production over.",
      sourceUrns: ["urn:li:activity:123"],
      sourceUrls: ["https://linkedin.com/feed/update/urn:li:activity:123"],
      approve: false,
      useAsStyle: false,
    }),
    createRes,
    new URL("http://127.0.0.1:4100/api/founder-hub/manual-drafts"),
    "owner-1",
    fakePool,
    undefined,
  );
  assert.equal(createRes.statusCode, 201);
  const createdBody = JSON.parse(createRes.body);
  assert.equal(createdBody.ok, true);
  assert.equal(createdBody.draft.status, "pending_review");
  assert.equal(createdBody.draft.title, "Cleanroom recovery check");
  assert.deepEqual(createdBody.draft.source_urns, ["urn:li:activity:123"]);

  // Update existing draft to approved
  const updateRes = mockResponse();
  await handleFounderHub(
    mockRequest("POST", "/api/founder-hub/manual-drafts", {
      draftId: createdBody.draft.id,
      title: "Cleanroom recovery check v2",
      text: "Updated manual draft copy.\n\nWhat failed during your last failover drill?",
      approve: true,
      useAsStyle: true,
    }),
    updateRes,
    new URL("http://127.0.0.1:4100/api/founder-hub/manual-drafts"),
    "owner-1",
    fakePool,
    undefined,
  );
  assert.equal(updateRes.statusCode, 200);
  const updatedBody = JSON.parse(updateRes.body);
  assert.equal(updatedBody.draft.status, "approved");
  assert.equal(updatedBody.draft.use_as_style, true);

  // Missing draft throws 404
  await assert.rejects(
    handleFounderHub(
      mockRequest("POST", "/api/founder-hub/manual-drafts", {
        draftId: "00000000-0000-4000-8000-000000000404",
        text: "Should 404",
      }),
      mockResponse(),
      new URL("http://127.0.0.1:4100/api/founder-hub/manual-drafts"),
      "owner-1",
      fakePool,
      undefined,
    ),
    (err: unknown) => err instanceof ApiError && err.status === 404,
  );
});

test("DELETE /api/founder-hub/manual-drafts/:id validates UUID, 404s when unowned, and deletes owned rows", async () => {
  const ownedId = "22222222-2222-4222-8222-222222222222";
  const fakePool = {
    query: async (_sql: string, params: unknown[] = []) => {
      if (params[0] === ownedId && params[1] === "owner-1") {
        return { rowCount: 1, rows: [{ id: ownedId }] };
      }
      return { rowCount: 0, rows: [] };
    },
  } as any;

  await assert.rejects(
    handleFounderHub(
      mockRequest("DELETE", "/api/founder-hub/manual-drafts/not-a-uuid"),
      mockResponse(),
      new URL("http://127.0.0.1:4100/api/founder-hub/manual-drafts/not-a-uuid"),
      "owner-1",
      fakePool,
      undefined,
    ),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );

  await assert.rejects(
    handleFounderHub(
      mockRequest("DELETE", `/api/founder-hub/manual-drafts/${ownedId}`),
      mockResponse(),
      new URL(`http://127.0.0.1:4100/api/founder-hub/manual-drafts/${ownedId}`),
      "different-owner",
      fakePool,
      undefined,
    ),
    (err: unknown) => err instanceof ApiError && err.status === 404,
  );

  const delRes = mockResponse();
  await handleFounderHub(
    mockRequest("DELETE", `/api/founder-hub/manual-drafts/${ownedId}`),
    delRes,
    new URL(`http://127.0.0.1:4100/api/founder-hub/manual-drafts/${ownedId}`),
    "owner-1",
    fakePool,
    undefined,
  );
  assert.equal(delRes.statusCode, 200);
  assert.deepEqual(JSON.parse(delRes.body), { ok: true, deletedId: ownedId });
});

test("POST /api/founder-hub/chat validates messages and chatWithLinkedInAssistant enforces GROQ_API_KEY", async () => {
  await assert.rejects(
    handleFounderHub(
      mockRequest("POST", "/api/founder-hub/chat", { messages: [] }),
      mockResponse(),
      new URL("http://127.0.0.1:4100/api/founder-hub/chat"),
      "owner-1",
      undefined,
      undefined,
    ),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );

  const prevKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    await assert.rejects(
      chatWithLinkedInAssistant({
        messages: [{ role: "user", content: "Critique my opening hook." }],
        references: [{ id: "1", author: "A", text: "Sample post" }],
      }),
      /GROQ_API_KEY/,
    );
  } finally {
    if (prevKey !== undefined) process.env.GROQ_API_KEY = prevKey;
  }
});

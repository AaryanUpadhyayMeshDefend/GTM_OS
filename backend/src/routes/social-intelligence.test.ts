import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import { createSocialIntelligenceController } from "./social-intelligence.js";

function makeReq(method: string, path: string, body?: unknown): { req: IncomingMessage; url: URL } {
  const payload = body !== undefined ? JSON.stringify(body) : "";
  const stream = Readable.from(payload ? [payload] : []) as IncomingMessage;
  stream.method = method;
  stream.url = path;
  stream.headers = { "content-type": "application/json" };
  return {
    req: stream,
    url: new URL(`http://127.0.0.1:4100${path}`),
  };
}

function makeRes() {
  let statusCode = 200;
  let body = "";
  const res = {
    headersSent: false,
    writeHead(this: { headersSent: boolean }, code: number) {
      statusCode = code;
      this.headersSent = true;
      return this;
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
      return this;
    },
  } as unknown as ServerResponse;

  return {
    res,
    json: () => ({ status: statusCode, data: body ? JSON.parse(body) : null }),
  };
}

test("DELETE /api/social-intelligence/linkedin/posts deletes post from DB and cascades cleanup", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  let released = false;
  const mockPool = {
    async connect() {
      return {
        async query(sql: string, params: unknown[] = []) {
          queries.push({ sql: sql.trim(), params });
          if (sql.includes("DELETE FROM social_linkedin_posts")) {
            return { rowCount: 1, rows: [{ post_id: "7401122334455" }] };
          }
          return { rowCount: 0, rows: [] };
        },
        release() {
          released = true;
        },
      };
    },
  } as unknown as Pool;

  const controller = createSocialIntelligenceController(() => mockPool);
  const { req, url } = makeReq("DELETE", "/api/social-intelligence/linkedin/posts", { postId: "7401122334455" });
  const r = makeRes();
  const handled = await controller.handleSocialIntelligence(req, r.res, url, "local-preview");

  assert.equal(handled, true);
  assert.equal(released, true);
  assert.equal(r.json().status, 200);
  assert.deepEqual(r.json().data, { deleted: true, postId: "7401122334455" });
  assert.ok(queries.some((q) => q.sql === "BEGIN"));
  assert.ok(queries.some((q) => q.sql.startsWith("DELETE FROM social_linkedin_posts")));
  assert.ok(queries.some((q) => q.sql.includes("social_linkedin_saved_posts")));
  assert.ok(
    queries.some(
      (q) =>
        q.sql.includes("linkedin_posts_corpus") &&
        Array.isArray(q.params[0]) &&
        (q.params[0] as string[]).includes("urn:li:activity:7401122334455"),
    ),
  );
  assert.ok(queries.some((q) => q.sql === "COMMIT"));
});

test("DELETE /api/social-intelligence/linkedin/posts returns 404 when missing and 400 when invalid", async () => {
  let rolledBack = false;
  const mockPool = {
    async connect() {
      return {
        async query(sql: string) {
          if (sql === "ROLLBACK") rolledBack = true;
          if (sql.includes("DELETE FROM social_linkedin_posts")) {
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
        release() {},
      };
    },
  } as unknown as Pool;

  const controller = createSocialIntelligenceController(() => mockPool);
  const missingReq = makeReq("DELETE", "/api/social-intelligence/linkedin/posts", { postId: "missing-post" });
  await assert.rejects(
    () => controller.handleSocialIntelligence(missingReq.req, makeRes().res, missingReq.url, "local-preview"),
    (err: unknown) => err instanceof ApiError && err.status === 404,
  );
  assert.equal(rolledBack, true);

  const invalidReq = makeReq("DELETE", "/api/social-intelligence/linkedin/posts", { postId: "   " });
  await assert.rejects(
    () => controller.handleSocialIntelligence(invalidReq.req, makeRes().res, invalidReq.url, "local-preview"),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );
});

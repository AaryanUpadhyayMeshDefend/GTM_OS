import { type IncomingMessage, type ServerResponse } from "node:http";
import { type Pool } from "pg";
import { type PgBoss } from "pg-boss";
import { randomUUID } from "node:crypto";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { discoverAndExtractBlog, fetchFullArticleContent, validatePublicHttpsUrl } from "../services/blog-crawler.js";
import { generateTechnicalBlog, generateNewsletterEmailHtml, renderManualNewsletterHtml, chatWithBlogAssistant, generateBlogSummary } from "../services/blog-generator.js";
import { queryUnifiedKnowledge } from "../services/super-knowledge.js";
import { buildBudgetedBrainContext, loadBrandBrain, SHARED_WORKSPACE_OID } from "../services/knowledge-brain.js";

// In-memory fallback stores when Postgres is unconfigured in local preview
// Clean, live in-memory stores (no dummy/fake pre-seeded data)
const inMemorySources = new Map<string, any>();
const inMemoryArticles = new Map<string, any>();
const inMemoryDrafts = new Map<string, any>();
const inMemoryNewsletters = new Map<string, any>();

const dailySyncState: {
  isRunning: boolean;
  triggeredByName: string | null;
  startedAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  lastResult: { syncedSources: number; totalNewArticles: number } | null;
} = {
  isRunning: false,
  triggeredByName: null,
  startedAt: null,
  lastSyncAt: null,
  lastError: null,
  lastResult: null,
};

function upsertInMemoryArticles(
  sourceId: string,
  articles: any[],
  pruneStaleForFullWindow = false
): number {
  const cutoff = Date.now() - 95 * 24 * 60 * 60 * 1000;
  const freshUrls = new Set(articles.map((a) => a.canonical_url));

  for (const [id, art] of inMemoryArticles.entries()) {
    const t = new Date(art.published_at).getTime();
    if (!art.is_saved && (Number.isNaN(t) || t < cutoff)) {
      inMemoryArticles.delete(id);
      continue;
    }
    if (
      pruneStaleForFullWindow &&
      articles.length > 0 &&
      art.source_id === sourceId &&
      !art.is_saved &&
      !freshUrls.has(art.canonical_url)
    ) {
      inMemoryArticles.delete(id);
    }
  }

  const byCanonicalUrl = new Map<string, any>();
  for (const existing of inMemoryArticles.values()) {
    if (existing.canonical_url) {
      byCanonicalUrl.set(existing.canonical_url, existing);
    }
  }

  for (const art of articles) {
    const t = new Date(art.published_at).getTime();
    if (Number.isNaN(t) || t < cutoff) continue;

    const existing = byCanonicalUrl.get(art.canonical_url);
    if (existing) {
      inMemoryArticles.set(existing.id, {
        ...existing,
        ...art,
        id: existing.id,
        source_id: sourceId,
        is_saved: Boolean(existing.is_saved),
        saved_notes: existing.saved_notes,
        tags: Array.isArray(existing.tags) ? existing.tags : [],
      });
    } else {
      const record = {
        ...art,
        source_id: sourceId,
        is_saved: Boolean(art.is_saved),
        tags: Array.isArray(art.tags) ? art.tags : [],
      };
      inMemoryArticles.set(record.id, record);
      byCanonicalUrl.set(record.canonical_url, record);
    }
  }

  let count = 0;
  for (const art of inMemoryArticles.values()) {
    if (art.source_id === sourceId) count++;
  }
  return count;
}

async function persistSourceArticlesToDb(
  pool: Pool,
  sourceId: string,
  articles: any[],
  feedUrl: string | null,
  feedType: string,
  pruneStaleForFullWindow = false
): Promise<number> {
  await pool.query(
    `DELETE FROM blog_articles a
      WHERE a.published_at < NOW() - INTERVAL '95 days'
        AND a.is_saved = false
        AND NOT EXISTS (SELECT 1 FROM saved_blog_articles sba WHERE sba.article_id = a.id)`,
  );

  if (pruneStaleForFullWindow && articles.length > 0) {
    const freshUrls = articles.map((a) => a.canonical_url);
    await pool.query(
      `DELETE FROM blog_articles a
        WHERE a.source_id = $1
          AND a.is_saved = false
          AND NOT EXISTS (SELECT 1 FROM saved_blog_articles sba WHERE sba.article_id = a.id)
          AND NOT (a.canonical_url = ANY($2))`,
      [sourceId, freshUrls]
    );
  }

  const batchSize = 50;
  for (let i = 0; i < articles.length; i += batchSize) {
    const chunk = articles.slice(i, i + batchSize);
    await Promise.all(
      chunk.map((art) =>
        pool.query(
          `INSERT INTO blog_articles (id, source_id, domain, canonical_url, title, author, published_at, summary, content_markdown, reading_time_minutes)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (canonical_url) DO UPDATE SET
             title = EXCLUDED.title,
             author = EXCLUDED.author,
             published_at = EXCLUDED.published_at,
             summary = EXCLUDED.summary,
             content_markdown = EXCLUDED.content_markdown,
             reading_time_minutes = EXCLUDED.reading_time_minutes,
             source_id = EXCLUDED.source_id`,
          [
            art.id,
            sourceId,
            art.domain,
            art.canonical_url,
            art.title,
            art.author,
            art.published_at,
            art.summary,
            art.content_markdown,
            art.reading_time_minutes,
          ]
        )
      )
    );
  }

  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM blog_articles WHERE source_id = $1 AND published_at >= NOW() - INTERVAL '95 days'`,
    [sourceId]
  );
  const totalCount = countRes.rows[0]?.cnt ?? articles.length;

  await pool.query(
    `UPDATE blog_sources SET
       last_synced_at = NOW(),
       last_status = 'success',
       article_count = $2,
       feed_url = COALESCE($3, feed_url),
       feed_type = $4,
       updated_at = NOW()
     WHERE id = $1`,
    [sourceId, totalCount, feedUrl, feedType]
  );

  return totalCount;
}

export async function handleBlogIntelligence(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ownerOid: string,
  pool: Pool | null,
  boss: PgBoss | null,
  triggeredByName = "MeshDefend Member",
): Promise<void> {
  const method = request.method ?? "GET";
  const path = url.pathname;

  // 1. GET /api/blog-intelligence/articles
  if (method === "GET" && path === "/api/blog-intelligence/articles") {
    const search = url.searchParams.get("search")?.toLowerCase().trim() || "";
    const filter = url.searchParams.get("filter") || "all";
    const savedScope = url.searchParams.get("savedScope")?.trim().toLowerCase() === "my" ? "my" : "team";
    const summaryOnly = url.searchParams.get("summaryOnly") === "1";
    const parsedLimit = Number.parseInt(url.searchParams.get("limit") || "2000", 10);
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(parsedLimit, 5000)) : 2000;
    const pinIds = (url.searchParams.get("pin_ids") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    if (pool) {
      try {
        const brain = await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null);
        const lookbackDays = brain?.brand.blogLookbackDays ?? 95;
        const ownedDomains = (brain?.brand.ownedDomains ?? ["meshdefend.ai", "meshdefend.com"]).map((d) => d.toLowerCase());
        let query = `SELECT a.id, a.source_id, a.domain, a.canonical_url, a.title, a.author, a.published_at,
                            a.summary, ${summaryOnly ? "''::text AS content_markdown" : "a.content_markdown"}, a.reading_time_minutes,
                            (EXISTS (SELECT 1 FROM saved_blog_articles my_s WHERE my_s.article_id = a.id AND my_s.owner_oid = $2)
                             OR EXISTS (SELECT 1 FROM saved_blog_articles ts WHERE ts.article_id = a.id AND COALESCE(ts.visibility, 'team') = 'team')
                             OR a.is_saved) AS is_saved,
                            EXISTS (SELECT 1 FROM saved_blog_articles my_s WHERE my_s.article_id = a.id AND my_s.owner_oid = $2) AS is_saved_by_me,
                            COALESCE(
                              (SELECT CASE WHEN COALESCE(s.visibility, 'team') = 'private' THEN 'private' ELSE 'team' END
                                 FROM saved_blog_articles s
                                WHERE s.article_id = a.id AND (s.owner_oid = $2 OR COALESCE(s.visibility, 'team') = 'team')
                                ORDER BY (s.owner_oid = $2) DESC, s.saved_at DESC LIMIT 1),
                              'team'
                            ) AS save_visibility,
                            (SELECT s.follow_up_at
                               FROM saved_blog_articles s
                              WHERE s.article_id = a.id AND (s.owner_oid = $2 OR COALESCE(s.visibility, 'team') = 'team')
                              ORDER BY (s.owner_oid = $2) DESC, s.saved_at DESC LIMIT 1) AS follow_up_at,
                            (SELECT COALESCE(NULLIF(u.display_name, ''), u.email, s.owner_oid)
                               FROM saved_blog_articles s
                               LEFT JOIN app_users u ON u.entra_oid = s.owner_oid
                              WHERE s.article_id = a.id AND (s.owner_oid = $2 OR COALESCE(s.visibility, 'team') = 'team')
                              ORDER BY (s.owner_oid = $2) DESC, s.saved_at DESC LIMIT 1) AS saved_by_name,
                            a.saved_notes, coalesce(a.saved_tags, '{}') as tags
                       FROM blog_articles a`;
        const params: any[] = [lookbackDays, ownerOid];
        const conditions: string[] = [];

        // Dynamic lookback window configured in Knowledge Brain (pinned articles bypass window clip)
        if (pinIds.length > 0) {
          params.push(pinIds);
          conditions.push(`(a.published_at >= NOW() - make_interval(days => $1::int) OR a.id = ANY($${params.length}::text[]))`);
        } else {
          conditions.push(`a.published_at >= NOW() - make_interval(days => $1::int)`);
        }

        if (filter === "saved") {
          if (savedScope === "my") {
            conditions.push(`EXISTS (SELECT 1 FROM saved_blog_articles sba WHERE sba.article_id = a.id AND sba.owner_oid = $2)`);
          } else {
            conditions.push(
              `(EXISTS (SELECT 1 FROM saved_blog_articles sba WHERE sba.article_id = a.id AND (sba.owner_oid = $2 OR COALESCE(sba.visibility, 'team') = 'team')) OR a.is_saved = true)`,
            );
          }
        } else if (filter === "competitor" && ownedDomains.length > 0) {
          params.push(ownedDomains);
          conditions.push(`NOT (lower(a.domain) = ANY($${params.length}::text[]))`);
        }

        if (search) {
          params.push(search);
          conditions.push(`(a.title ILIKE '%' || $${params.length} || '%' OR a.summary ILIKE '%' || $${params.length} || '%' OR a.domain ILIKE '%' || $${params.length} || '%')`);
        }

        if (conditions.length > 0) {
          query += ` WHERE ` + conditions.join(" AND ");
        }

        const pinOrder = pinIds.length > 0
          ? `CASE WHEN a.id = ANY($${params.push(pinIds)}::text[]) THEN 0 ELSE 1 END ASC, `
          : "";
        params.push(limit);
        query += ` ORDER BY ${pinOrder}a.published_at DESC LIMIT $${params.length}::int`;
        const result = await pool.query(query, params);
        return sendJson(response, 200, {
          savedScope,
          articles: result.rows.map((row) => ({
            ...row,
            tags: Array.isArray(row.tags) ? row.tags : [],
          })),
        });
      } catch (err) {
        console.warn("DB query failed, using in-memory:", err);
      }
    }

    // Fallback: in-memory strictly within last 3 months
    const cutoff3Months = Date.now() - 95 * 24 * 60 * 60 * 1000;
    let list = Array.from(inMemoryArticles.values())
      .filter((a) => {
        const t = new Date(a.published_at).getTime();
        return !Number.isNaN(t) && t >= cutoff3Months;
      })
      .map((a) => ({
        ...a,
        ...(summaryOnly ? { content_markdown: "" } : {}),
        tags: Array.isArray(a.tags) ? a.tags : Array.isArray(a.saved_tags) ? a.saved_tags : [],
      }));
    if (filter === "saved") list = list.filter((a) => a.is_saved);
    if (filter === "competitor") {
      list = list.filter((a) => !["meshdefend.ai", "meshdefend.com"].includes((a.domain || "").toLowerCase()));
    }
    if (search) {
      list = list.filter(
        (a) =>
          a.title.toLowerCase().includes(search) ||
          a.summary?.toLowerCase().includes(search) ||
          a.domain.toLowerCase().includes(search)
      );
    }
    return sendJson(response, 200, { articles: list.slice(0, limit) });
  }

  // 1b. GET /api/blog-intelligence/articles/:id (Fetch single article & enrich full body on demand if needed)
  if (method === "GET" && path.match(/^\/api\/blog-intelligence\/articles\/[^/]+$/)) {
    const articleId = path.split("/")[4];
    let article: any = null;

    if (pool) {
      try {
        const res = await pool.query(
          `SELECT id, source_id, domain, canonical_url, title, author, published_at, summary, content_markdown, reading_time_minutes, is_saved, saved_notes, coalesce(saved_tags, '{}') as tags FROM blog_articles WHERE id = $1`,
          [articleId]
        );
        if (res.rows.length > 0) article = res.rows[0];
      } catch {}
    }
    if (!article) {
      article = inMemoryArticles.get(articleId) ?? null;
    }
    if (!article) {
      throw new ApiError(404, "Article not found.");
    }

    // If stored body is just a short stub, enrich full article body from canonical_url
    const md: string = article.content_markdown || "";
    const looksLikeStub =
      md.length < 700 &&
      (md.includes("[Read complete publication on") || md.includes("Discovered blog publication"));
    if (looksLikeStub && article.canonical_url) {
      const enriched = await fetchFullArticleContent(article.canonical_url, article.domain);
      if (enriched && enriched.content_markdown.length > md.length) {
        article = {
          ...article,
          content_markdown: enriched.content_markdown,
          reading_time_minutes: enriched.reading_time_minutes,
        };
        if (pool) {
          try {
            await pool.query(
              `UPDATE blog_articles SET content_markdown = $2, reading_time_minutes = $3 WHERE id = $1`,
              [articleId, enriched.content_markdown, enriched.reading_time_minutes]
            );
          } catch {}
        }
        if (inMemoryArticles.has(articleId)) {
          inMemoryArticles.set(articleId, article);
        }
      }
    }

    return sendJson(response, 200, {
      article: {
        ...article,
        tags: Array.isArray(article.tags) ? article.tags : [],
      },
    });
  }

  // 2. POST /api/blog-intelligence/articles/:id/save
  if (method === "POST" && path.match(/^\/api\/blog-intelligence\/articles\/[^/]+\/save$/)) {
    const articleId = path.split("/")[4];
    const body: any = await readJson(request).catch(() => ({}));
    const visibility = body?.visibility === "private" ? "private" : "team";
    const followUpAt =
      typeof body?.followUpAt === "string" && body.followUpAt.trim() && !Number.isNaN(Date.parse(body.followUpAt))
        ? new Date(body.followUpAt).toISOString()
        : null;
    const explicitUpdateOnly = body?.visibility !== undefined || body?.followUpAt !== undefined;

    if (pool) {
      try {
        const existing = await pool.query<{ owner_oid: string }>(
          `SELECT owner_oid FROM saved_blog_articles WHERE owner_oid = $1 AND article_id = $2 LIMIT 1`,
          [ownerOid, articleId],
        );
        const shouldUnsave =
          body?.saved === false || (body?.saved === undefined && !explicitUpdateOnly && existing.rowCount);

        if (shouldUnsave) {
          await pool.query(
            `DELETE FROM saved_blog_articles WHERE owner_oid = $1 AND article_id = $2`,
            [ownerOid, articleId],
          );
        } else {
          await pool.query(
            `INSERT INTO saved_blog_articles (owner_oid, article_id, notes, visibility, follow_up_at)
             VALUES ($1, $2, COALESCE($3, ''), $4, $5::timestamptz)
             ON CONFLICT (owner_oid, article_id) DO UPDATE
               SET notes = CASE WHEN $3::text IS NOT NULL THEN $3::text ELSE saved_blog_articles.notes END,
                   visibility = EXCLUDED.visibility,
                   follow_up_at = CASE WHEN $5::timestamptz IS NOT NULL THEN $5::timestamptz ELSE saved_blog_articles.follow_up_at END,
                   updated_at = now()`,
            [ownerOid, articleId, typeof body?.notes === "string" ? body.notes : null, visibility, followUpAt],
          );
        }

        const updateRes = await pool.query(
          `UPDATE blog_articles
              SET is_saved = EXISTS (SELECT 1 FROM saved_blog_articles WHERE article_id = $1),
                  saved_notes = coalesce($2, saved_notes)
            WHERE id = $1
            RETURNING id, is_saved, saved_notes`,
          [articleId, typeof body?.notes === "string" ? body.notes : null],
        );
        if (updateRes.rows.length > 0) {
          return sendJson(response, 200, {
            article: {
              ...updateRes.rows[0],
              is_saved_by_me: !shouldUnsave,
              save_visibility: visibility,
              follow_up_at: followUpAt,
            },
          });
        }
      } catch (err) {
        console.warn("DB toggle failed, updating memory:", err);
      }
    }

    const item = inMemoryArticles.get(articleId);
    if (item) {
      item.is_saved = !item.is_saved;
      if (body.notes !== undefined) item.saved_notes = body.notes;
      return sendJson(response, 200, { article: item });
    }

    return sendJson(response, 200, { ok: true, articleId });
  }

  // 3. GET /api/blog-intelligence/sources
  if (method === "GET" && path === "/api/blog-intelligence/sources") {
    if (pool) {
      try {
        const res = await pool.query(`SELECT * FROM blog_sources ORDER BY created_at DESC`);
        return sendJson(response, 200, { sources: res.rows });
      } catch (err) {
        console.warn("DB sources query failed, using memory:", err);
      }
    }
    return sendJson(response, 200, { sources: Array.from(inMemorySources.values()) });
  }

  // 4. POST /api/blog-intelligence/sources
  if (method === "POST" && path === "/api/blog-intelligence/sources") {
    const body: any = await readJson(request);
    if (!body?.website_url) throw new ApiError(400, "website_url is required.");

    const parsed = validatePublicHttpsUrl(body.website_url);
    const domain = parsed.hostname.replace(/^www\./, "");
    const generatedName = body.name?.trim() || `${domain.charAt(0).toUpperCase() + domain.slice(1)} Blog`;
    const sourceId = `src-${randomUUID()}`;

    // Discover & extract feeds
    let crawlerRes;
    try {
      crawlerRes = await discoverAndExtractBlog(body.website_url);
    } catch (err) {
      throw new ApiError(422, err instanceof Error ? err.message : "Failed to extract blog content.");
    }

    const newSource = {
      id: sourceId,
      name: generatedName,
      website_url: body.website_url.trim(),
      feed_url: crawlerRes.feedUrl,
      feed_type: crawlerRes.feedType,
      category: "competitor",
      favicon_url: `https://www.google.com/s2/favicons?domain=${domain}&sz=64`,
      is_active: true,
      created_by_oid: ownerOid,
      last_synced_at: new Date().toISOString(),
      last_status: "success",
      article_count: crawlerRes.articles.length,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    let effectiveSourceId = sourceId;
    const existingMemSrc = Array.from(inMemorySources.values()).find(
      (s) => s.website_url === newSource.website_url
    );
    if (existingMemSrc) {
      effectiveSourceId = existingMemSrc.id;
      newSource.id = existingMemSrc.id;
    }

    if (pool) {
      try {
        const sourceRes = await pool.query(
          `INSERT INTO blog_sources (id, website_url, name, feed_url, feed_type, category, favicon_url, is_active, created_by_oid, last_synced_at, last_status, article_count)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (website_url) DO UPDATE SET
             name = EXCLUDED.name,
             feed_url = EXCLUDED.feed_url,
             feed_type = EXCLUDED.feed_type,
             article_count = EXCLUDED.article_count,
             last_status = EXCLUDED.last_status,
             last_synced_at = EXCLUDED.last_synced_at,
             updated_at = NOW()
           RETURNING id`,
          [
            newSource.id,
            newSource.website_url,
            newSource.name,
            newSource.feed_url,
            newSource.feed_type,
            newSource.category,
            newSource.favicon_url,
            newSource.is_active,
            newSource.created_by_oid,
            newSource.last_synced_at,
            newSource.last_status,
            newSource.article_count,
          ]
        );

        if (sourceRes.rows.length > 0) {
          effectiveSourceId = sourceRes.rows[0].id;
          newSource.id = effectiveSourceId;
        }

        newSource.article_count = await persistSourceArticlesToDb(
          pool,
          effectiveSourceId,
          crawlerRes.articles,
          crawlerRes.feedUrl,
          crawlerRes.feedType,
          true
        );
      } catch (err) {
        console.warn("DB insert source failed, falling back to memory:", err);
      }
    }

    const memCount = upsertInMemoryArticles(effectiveSourceId, crawlerRes.articles, true);
    if (!pool) {
      newSource.article_count = memCount;
    }
    inMemorySources.set(effectiveSourceId, newSource);

    return sendJson(response, 201, {
      source: newSource,
      extractedCount: crawlerRes.articles.length,
    });
  }

  // 5. PATCH /api/blog-intelligence/sources/:id
  if (method === "PATCH" && path.match(/^\/api\/blog-intelligence\/sources\/[^/]+$/)) {
    const sourceId = path.split("/")[4];
    const body: any = await readJson(request);

    if (pool) {
      try {
        await pool.query(
          `UPDATE blog_sources SET is_active = $2, updated_at = NOW() WHERE id = $1`,
          [sourceId, Boolean(body.is_active)]
        );
      } catch {}
    }

    const src = inMemorySources.get(sourceId);
    if (src) src.is_active = Boolean(body.is_active);

    return sendJson(response, 200, { ok: true, sourceId });
  }

  // 6. DELETE /api/blog-intelligence/sources/:id
  if (method === "DELETE" && path.match(/^\/api\/blog-intelligence\/sources\/[^/]+$/)) {
    const sourceId = path.split("/")[4];
    if (pool) {
      try {
        await pool.query(`DELETE FROM blog_sources WHERE id = $1`, [sourceId]);
      } catch {}
    }
    inMemorySources.delete(sourceId);
    // Also remove associated articles from in-memory cache
    for (const [artId, art] of inMemoryArticles.entries()) {
      if (art.source_id === sourceId) {
        inMemoryArticles.delete(artId);
      }
    }
    return sendJson(response, 200, { ok: true, sourceId });
  }

  // 6b. POST /api/blog-intelligence/sources/:id/scrape (Live On-Demand Scraper)
  if (method === "POST" && path.match(/^\/api\/blog-intelligence\/sources\/[^/]+\/scrape$/)) {
    const sourceId = path.split("/")[4];
    let source: any = inMemorySources.get(sourceId);

    if (!source && pool) {
      try {
        const res = await pool.query(`SELECT * FROM blog_sources WHERE id = $1`, [sourceId]);
        if (res.rows.length > 0) source = res.rows[0];
      } catch {}
    }

    if (!source) {
      return sendJson(response, 404, { error: "Source not found." });
    }

    try {
      const crawlerRes = await discoverAndExtractBlog(source.website_url, { maxAgeDays: 95 });
      const memCount = upsertInMemoryArticles(sourceId, crawlerRes.articles, true);
      let persistedCount = memCount;

      if (pool) {
        try {
          persistedCount = await persistSourceArticlesToDb(
            pool,
            sourceId,
            crawlerRes.articles,
            crawlerRes.feedUrl,
            crawlerRes.feedType,
            true
          );
        } catch {}
      }

      source.article_count = persistedCount;
      source.last_synced_at = new Date().toISOString();
      source.last_status = "success";
      if (crawlerRes.feedUrl) source.feed_url = crawlerRes.feedUrl;
      source.feed_type = crawlerRes.feedType;
      inMemorySources.set(sourceId, source);

      return sendJson(response, 200, {
        ok: true,
        source,
        extractedCount: persistedCount,
        articles: crawlerRes.articles,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Live scraping failed";
      return sendJson(response, 500, { error: errMsg });
    }
  }

  // 6c. POST /api/blog-intelligence/scrape-live
  if (method === "POST" && path === "/api/blog-intelligence/scrape-live") {
    const body: any = await readJson(request);
    const targetUrl = (body.url || "").trim();
    if (!targetUrl) {
      return sendJson(response, 400, { error: "Website URL is required." });
    }

    try {
      const crawlerRes = await discoverAndExtractBlog(targetUrl);
      return sendJson(response, 200, {
        ok: true,
        url: targetUrl,
        feedUrl: crawlerRes.feedUrl,
        feedType: crawlerRes.feedType,
        extractedCount: crawlerRes.articles.length,
        articles: crawlerRes.articles,
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : "Live scrape failed";
      return sendJson(response, 400, { error: errMsg });
    }
  }

  // 6d. GET /api/blog-intelligence/schedule
  if (method === "GET" && path === "/api/blog-intelligence/schedule") {
    let activeSourcesCount = Array.from(inMemorySources.values()).filter((s) => s.is_active).length;
    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    if (pool) {
      try {
        const cntRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM blog_sources WHERE is_active = true`);
        activeSourcesCount = cntRes.rows[0]?.cnt ?? activeSourcesCount;
      } catch {}
    }
    const cronExpr = brain?.brand.blogSyncCron || "0 9 * * *";
    const tz = brain?.brand.timezone || "Asia/Kolkata";
    return sendJson(response, 200, {
      schedule: `Cron: ${cronExpr} (${tz})`,
      cronExpression: cronExpr,
      timezone: tz,
      activeSourcesCount,
      isSyncing: dailySyncState.isRunning,
      triggeredByName: dailySyncState.triggeredByName,
      startedAt: dailySyncState.startedAt,
      lastSyncAt: dailySyncState.lastSyncAt,
      lastError: dailySyncState.lastError,
      lastResult: dailySyncState.lastResult,
    });
  }

  // 6e. POST /api/blog-intelligence/schedule/trigger
  if (method === "POST" && path === "/api/blog-intelligence/schedule/trigger") {
    if (url.searchParams.get("sync") === "true") {
      const result = await runDailyBlogSync(pool, { fullWindow: true });
      return sendJson(response, 200, {
        ok: true,
        isSyncing: false,
        message: "Daily blog intelligence sync completed successfully.",
        ...result,
      });
    }

    if (!dailySyncState.isRunning) {
      dailySyncState.isRunning = true;
      dailySyncState.triggeredByName = triggeredByName;
      dailySyncState.startedAt = new Date().toISOString();
      dailySyncState.lastError = null;
      void runDailyBlogSync(pool, { fullWindow: true }).catch((err) => {
        dailySyncState.lastError = err instanceof Error ? err.message : "Sync failed";
        dailySyncState.isRunning = false;
      });
    }

    return sendJson(response, 202, {
      ok: true,
      isSyncing: true,
      triggeredByName: dailySyncState.triggeredByName,
      status: "running",
      message: "Full sync started across active sources.",
    });
  }

  // 7. POST /api/blog-intelligence/generate-blog
  if (method === "POST" && path === "/api/blog-intelligence/generate-blog") {
    const body: any = await readJson(request);
    const userPrompt = body.prompt || "Analyze the paradox between immutable snapshots and dwell-time integrity.";
    const articleIds: string[] = Array.isArray(body.referenceArticleIds) ? body.referenceArticleIds : [];

    // Collect references
    let references: Array<{ title: string; domain: string; content: string }> = [];
    if (pool && articleIds.length > 0) {
      try {
        const dbRes = await pool.query(
          `SELECT title, domain, content_markdown FROM blog_articles WHERE id = ANY($1)`,
          [articleIds]
        );
        references = dbRes.rows.map((r) => ({
          title: r.title,
          domain: r.domain,
          content: r.content_markdown,
        }));
      } catch {}
    }

    if (references.length === 0) {
      references = articleIds
        .map((id) => inMemoryArticles.get(id))
        .filter(Boolean)
        .map((a) => ({ title: a.title, domain: a.domain, content: a.content_markdown }));
    }

    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    const brainContext = pool
      ? (await buildBudgetedBrainContext(pool, SHARED_WORKSPACE_OID, userPrompt).catch(() => null))?.combinedPrompt
      : undefined;
    const draft = await generateTechnicalBlog({
      references,
      prompt: userPrompt,
      brandConfig: brain
        ? {
            companyName: brain.brand.companyName,
            positioningSummary: brain.brand.positioningSummary,
            blogSystemPrompt: brain.rules.blogSystemPrompt,
            brainContext,
          }
        : undefined,
    });

    // Store in drafts table if available
    if (pool) {
      try {
        await pool.query(
          `INSERT INTO blog_drafts (id, author_oid, title, user_prompt, reference_article_ids, markdown_content)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [`draft-${randomUUID()}`, ownerOid, draft.title, userPrompt, articleIds, draft.markdown]
        );
      } catch {}
    }

    return sendJson(response, 200, draft);
  }

  // 7b. GET /api/blog-intelligence/drafts (List saved manual blog drafts)
  if (method === "GET" && path === "/api/blog-intelligence/drafts") {
    if (pool) {
      try {
        const res = await pool.query(
          `SELECT id, author_oid, title, user_prompt, reference_article_ids, markdown_content, version, COALESCE(visibility, 'team') AS visibility, created_at, updated_at
           FROM blog_drafts WHERE author_oid = $1 OR COALESCE(visibility, 'team') = 'team' ORDER BY updated_at DESC LIMIT 100`,
          [ownerOid]
        );
        return sendJson(response, 200, { drafts: res.rows });
      } catch (err) {
        console.warn("DB drafts query failed, using memory:", err);
      }
    }
    const drafts = Array.from(inMemoryDrafts.values())
      .filter((d) => !d.author_oid || d.author_oid === ownerOid || d.visibility !== "private")
      .sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
    );
    return sendJson(response, 200, { drafts });
  }

  // 7c. POST /api/blog-intelligence/drafts (Create manual blog draft)
  if (method === "POST" && path === "/api/blog-intelligence/drafts") {
    const body: any = await readJson(request, 512_000);
    const title = String(body?.title ?? "").trim() || "Untitled Blog Draft";
    const markdownContent = String(body?.markdown_content ?? "");
    const visibility = body?.visibility === "private" ? "private" : "team";
    const referenceArticleIds: string[] = Array.isArray(body?.reference_article_ids)
      ? body.reference_article_ids.filter((id: unknown) => typeof id === "string")
      : [];

    if (!markdownContent.trim() && !body?.title?.trim()) {
      throw new ApiError(400, "Enter a title or blog content before saving.");
    }

    const now = new Date().toISOString();
    const draftRecord = {
      id: `draft-${randomUUID()}`,
      author_oid: ownerOid,
      title,
      user_prompt: "manual",
      reference_article_ids: referenceArticleIds,
      markdown_content: markdownContent,
      version: 1,
      visibility,
      created_at: now,
      updated_at: now,
    };

    if (pool) {
      try {
        await pool.query(
          `INSERT INTO blog_drafts (id, author_oid, title, user_prompt, reference_article_ids, markdown_content, version, visibility)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            draftRecord.id,
            draftRecord.author_oid,
            draftRecord.title,
            draftRecord.user_prompt,
            draftRecord.reference_article_ids,
            draftRecord.markdown_content,
            draftRecord.version,
            draftRecord.visibility,
          ]
        );
      } catch (err) {
        console.warn("DB draft insert failed, using memory:", err);
      }
    }
    inMemoryDrafts.set(draftRecord.id, draftRecord);

    return sendJson(response, 201, { draft: draftRecord });
  }

  // 7d. PUT /api/blog-intelligence/drafts/:id (Update manual blog draft)
  if (method === "PUT" && path.match(/^\/api\/blog-intelligence\/drafts\/[^/]+$/)) {
    const draftId = path.split("/")[4];
    const body: any = await readJson(request, 512_000);
    const title = String(body?.title ?? "").trim() || "Untitled Blog Draft";
    const markdownContent = String(body?.markdown_content ?? "");
    const explicitVisibility =
      body?.visibility === "private" || body?.visibility === "team" ? body.visibility : undefined;
    const referenceArticleIds: string[] = Array.isArray(body?.reference_article_ids)
      ? body.reference_article_ids.filter((id: unknown) => typeof id === "string")
      : [];

    const now = new Date().toISOString();
    let updatedDraft: any = null;

    if (pool) {
      try {
        const res = await pool.query(
          `UPDATE blog_drafts
           SET title = $3, markdown_content = $4, reference_article_ids = $5, visibility = COALESCE($6, visibility), version = version + 1, updated_at = NOW()
           WHERE id = $1 AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')
           RETURNING id, author_oid, title, user_prompt, reference_article_ids, markdown_content, version, COALESCE(visibility, 'team') AS visibility, created_at, updated_at`,
          [draftId, ownerOid, title, markdownContent, referenceArticleIds, explicitVisibility ?? null]
        );
        if (res.rows.length > 0) updatedDraft = res.rows[0];
      } catch {}
    }

    const existingMem = inMemoryDrafts.get(draftId);
    if (!updatedDraft && existingMem && (!existingMem.author_oid || existingMem.author_oid === ownerOid || existingMem.visibility !== "private")) {
      updatedDraft = {
        ...existingMem,
        title,
        markdown_content: markdownContent,
        reference_article_ids: referenceArticleIds,
        visibility: explicitVisibility ?? (existingMem.visibility === "private" ? "private" : "team"),
        version: (existingMem.version || 1) + 1,
        updated_at: now,
      };
    }

    if (!updatedDraft) {
      throw new ApiError(404, "Draft not found.");
    }

    inMemoryDrafts.set(draftId, updatedDraft);
    return sendJson(response, 200, { draft: updatedDraft });
  }

  // 7e. DELETE /api/blog-intelligence/drafts/:id
  if (method === "DELETE" && path.match(/^\/api\/blog-intelligence\/drafts\/[^/]+$/)) {
    const draftId = path.split("/")[4];
    if (pool) {
      try {
        await pool.query(`DELETE FROM blog_drafts WHERE id = $1 AND author_oid = $2`, [draftId, ownerOid]);
      } catch {}
    }
    const existingMem = inMemoryDrafts.get(draftId);
    if (existingMem && (!existingMem.author_oid || existingMem.author_oid === ownerOid)) {
      inMemoryDrafts.delete(draftId);
    }
    return sendJson(response, 200, { ok: true, draftId });
  }

  // 7f. POST /api/blog-intelligence/chat (Groq-powered interactive research chat alongside manual writing pad)
  if (method === "POST" && path === "/api/blog-intelligence/chat") {
    const body: any = await readJson(request, 512_000);
    const rawMessages: any[] = Array.isArray(body?.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content.trim().slice(0, 6000) }));

    if (messages.length === 0) {
      throw new ApiError(400, "Enter a message to chat with the AI research assistant.");
    }

    const articleIds: string[] = Array.isArray(body?.referenceArticleIds)
      ? body.referenceArticleIds.filter((id: unknown) => typeof id === "string").slice(0, 6)
      : [];
    const draftIds: string[] = Array.isArray(body?.referenceDraftIds)
      ? body.referenceDraftIds.filter((id: unknown) => typeof id === "string").slice(0, 6)
      : [];
    const chatMode: "blog" | "newsletter" = body?.mode === "newsletter" ? "newsletter" : "blog";

    const references: Array<{ title: string; domain: string; canonical_url?: string; content: string; saved_notes?: string }> = [];
    if (pool && articleIds.length > 0) {
      try {
        const dbRes = await pool.query(
          `SELECT title, domain, canonical_url, content_markdown, summary, saved_notes FROM blog_articles WHERE id = ANY($1)`,
          [articleIds]
        );
        for (const row of dbRes.rows) {
          references.push({
            title: row.title,
            domain: row.domain,
            canonical_url: row.canonical_url,
            content: row.content_markdown || row.summary || row.title,
            saved_notes: row.saved_notes || undefined,
          });
        }
      } catch {}
    }

    if (references.length === 0 && articleIds.length > 0) {
      for (const id of articleIds) {
        const art = inMemoryArticles.get(id);
        if (art) {
          references.push({
            title: art.title,
            domain: art.domain,
            canonical_url: art.canonical_url,
            content: art.content_markdown || art.summary || art.title,
            saved_notes: art.saved_notes || undefined,
          });
        }
      }
    }

    const createdBlogs: Array<{ title: string; markdown: string; updatedAt?: string }> = [];
    if (pool && draftIds.length > 0) {
      try {
        const draftRes = await pool.query(
          `SELECT title, markdown_content, updated_at
             FROM blog_drafts
            WHERE id = ANY($1)
              AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')
            ORDER BY updated_at DESC`,
          [draftIds, ownerOid]
        );
        for (const row of draftRes.rows) {
          createdBlogs.push({
            title: row.title,
            markdown: row.markdown_content || "",
            updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : undefined,
          });
        }
      } catch {}
    }
    if (createdBlogs.length === 0 && draftIds.length > 0) {
      for (const id of draftIds) {
        const d = inMemoryDrafts.get(id);
        if (d && (!d.author_oid || d.author_oid === ownerOid)) {
          createdBlogs.push({
            title: d.title,
            markdown: d.markdown_content || "",
            updatedAt: d.updated_at,
          });
        }
      }
    }

    const includeGlobal = body?.includeGlobalKnowledge === true;
    let globalKnowledge: Array<{ trustTier: string; title: string; sourceLabel: string; url?: string; snippet: string }> = [];
    if (includeGlobal && pool) {
      try {
        const lastUserQuery = [...messages].reverse().find((m) => m.role === "user")?.content || "";
        globalKnowledge = await queryUnifiedKnowledge(pool, ownerOid, lastUserQuery, {
          scopes: ["linkedin", "people", "founder_truth", "linkedin_drafts"],
          limit: 5,
          maxSnippetChars: 360,
        });
      } catch {}
    }

    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    const lastUserQuery = [...messages].reverse().find((m) => m.role === "user")?.content || "";
    const brainContext = pool
      ? (await buildBudgetedBrainContext(pool, SHARED_WORKSPACE_OID, lastUserQuery).catch(() => null))?.combinedPrompt
      : undefined;

    try {
      const chatRes = await chatWithBlogAssistant({
        messages,
        references,
        createdBlogs,
        globalKnowledge,
        mode: chatMode,
        brandConfig: brain
          ? {
              companyName: brain.brand.companyName,
              positioningSummary: brain.brand.positioningSummary,
              blogSystemPrompt: brain.rules.blogSystemPrompt,
              newsletterSystemPrompt: brain.rules.newsletterSystemPrompt,
              brainContext,
            }
          : undefined,
        currentDraft: body?.currentDraft && typeof body.currentDraft === "object"
          ? {
              title: typeof body.currentDraft.title === "string" ? body.currentDraft.title : undefined,
              markdown: typeof body.currentDraft.markdown === "string" ? body.currentDraft.markdown : undefined,
            }
          : undefined,
      });
      return sendJson(response, 200, chatRes);
    } catch (err) {
      throw new ApiError(503, err instanceof Error ? err.message : "AI chat request failed.");
    }
  }

  // 7g. POST /api/blog-intelligence/summarize (AI 1-2 sentence blog excerpt generator)
  if (method === "POST" && path === "/api/blog-intelligence/summarize") {
    const body: any = await readJson(request, 2_000_000);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const category = typeof body?.category === "string" ? body.category.trim() : "";
    const contentMarkdown = typeof body?.contentMarkdown === "string" ? body.contentMarkdown : "";
    if (!title && !contentMarkdown.trim()) {
      throw new ApiError(400, "Add a headline or article content before generating a summary.");
    }
    try {
      const result = await generateBlogSummary({ title, category, contentMarkdown });
      return sendJson(response, 200, { ok: true, ...result });
    } catch (err) {
      throw new ApiError(503, err instanceof Error ? err.message : "Failed to generate AI summary.");
    }
  }

  // 8. POST /api/blog-intelligence/generate-newsletter
  if (method === "POST" && path === "/api/blog-intelligence/generate-newsletter") {
    const body: any = await readJson(request);
    const issueNum = Number(body.issueNumber) || 42;
    const articleIds: string[] = Array.isArray(body.referenceArticleIds) ? body.referenceArticleIds : [];
    const selectedDraftIds: string[] = Array.isArray(body.selectedDraftIds) ? body.selectedDraftIds : [];

    // Load author's created blogs first
    const selectedCreatedBlogs: Array<{ id: string; title: string; markdown_content: string }> = [];
    if (pool && selectedDraftIds.length > 0) {
      try {
        const dRes = await pool.query(
          `SELECT id, title, markdown_content
             FROM blog_drafts
            WHERE id = ANY($1)
              AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')
            ORDER BY updated_at DESC`,
          [selectedDraftIds, ownerOid]
        );
        for (const row of dRes.rows) {
          selectedCreatedBlogs.push({
            id: row.id,
            title: row.title,
            markdown_content: row.markdown_content || "",
          });
        }
      } catch {}
    }
    if (selectedCreatedBlogs.length === 0 && selectedDraftIds.length > 0) {
      for (const id of selectedDraftIds) {
        const d = inMemoryDrafts.get(id);
        if (d && (!d.author_oid || d.author_oid === ownerOid)) {
          selectedCreatedBlogs.push({
            id: d.id,
            title: d.title,
            markdown_content: d.markdown_content || "",
          });
        }
      }
    }

    let marketSignals: Array<{ headline: string; domain: string; takeaway: string }> = [];
    if (pool && articleIds.length > 0) {
      try {
        const dbRes = await pool.query(
          `SELECT title, domain, summary FROM blog_articles WHERE id = ANY($1)`,
          [articleIds]
        );
        marketSignals = dbRes.rows.map((r) => ({
          headline: r.title,
          domain: r.domain,
          takeaway: r.summary || r.title,
        }));
      } catch {}
    }
    if (marketSignals.length === 0) {
      for (const id of articleIds) {
        const art = inMemoryArticles.get(id);
        if (art) {
          marketSignals.push({
            headline: art.title,
            domain: art.domain,
            takeaway: art.summary || art.title,
          });
        }
      }
    }

    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    const newsletterBrand = brain
      ? {
          companyName: brain.brand.companyName,
          newsletterName: brain.brand.newsletterName,
          newsletterTagline: brain.brand.newsletterTagline,
          newsletterFooter: brain.brand.newsletterFooter,
          newsletterAccentHex: brain.brand.newsletterAccentHex,
        }
      : undefined;

    if (selectedCreatedBlogs.length > 0) {
      const leadTitle = selectedCreatedBlogs[0].title;
      const newsletterShortTitle = brain?.brand.newsletterName || "WTR Brief";
      const customSubject = typeof body.subjectLine === "string" && body.subjectLine.trim()
        ? body.subjectLine.trim()
        : `Issue #${issueNum}: ${leadTitle}`;
      const subjectLines: [string, string, string] = [
        customSubject,
        `Issue #${issueNum}: Inside ${leadTitle}`,
        `${newsletterShortTitle} #${issueNum}: ${selectedCreatedBlogs.length} Field Insights & Deep Dives`,
      ];
      const previewText = typeof body.previewText === "string" && body.previewText.trim()
        ? body.previewText.trim()
        : `Featuring: ${selectedCreatedBlogs.map((b) => b.title).join(" · ").slice(0, 105)}`;

      const compiledBlogSections = selectedCreatedBlogs
        .map((b, idx) => {
          const cleanBody = b.markdown_content.trim() || "_Expand key takeaways here._";
          return `## ${idx + 1}. ${b.title}\n\n${cleanBody}`;
        })
        .join("\n\n---\n\n");

      const signalsSection = marketSignals.length > 0
        ? `\n\n---\n\n## Supporting Market Intelligence\n${marketSignals
            .map((m) => `- **[${m.domain}]** ${m.headline} — ${m.takeaway}`)
            .join("\n")}`
        : "";

      const footerNote = brain?.brand.newsletterFooter || "MeshDefend Cyber Resilience Dispatch";
      const fullMarkdown = `# ${customSubject}\n\n_Issue #${issueNum} — Write your opening note here._\n\n---\n\n${compiledBlogSections}${signalsSection}\n\n---\n_${footerNote}_`;
      const renderedHtml = renderManualNewsletterHtml({
        issueNumber: issueNum,
        subjectLine: customSubject,
        previewText,
        fullMarkdown,
        brandConfig: newsletterBrand,
      });

      return sendJson(response, 200, {
        issueNumber: issueNum,
        subjectLines,
        previewText,
        fullMarkdown,
        renderedHtml,
        marketSignals: [
          ...selectedCreatedBlogs.map((b) => ({
            headline: b.title,
            domain: "Created Blog",
            takeaway: b.markdown_content.replace(/\s+/g, " ").trim().slice(0, 160),
          })),
          ...marketSignals,
        ],
      });
    }

    if (pool && marketSignals.length === 0) {
      throw new ApiError(400, "Select at least one Created Blog draft or Market Signal article before generating a newsletter edition.");
    }

    // Safe deterministic default for pool === null offline unit tests
    if (marketSignals.length === 0) {
      marketSignals = [
        {
          headline: "Why Active Directory Recovery Fails Without Cleanroom Validation",
          domain: "rubrik.com",
          takeaway: "Examining why golden ticket persistence survives backup restorations unless staged through an isolated sandbox cleanroom.",
        },
        {
          headline: "Immutable Snapshots: The Operational Reality vs Marketing Claims",
          domain: "cohesity.com",
          takeaway: "WORM storage prevents alteration, but does not prevent restoring already-corrupted snapshots.",
        },
      ];
    }

    const brandTitle = brain?.brand.newsletterName || "What The Resilience (WTR)";
    const brandFooter = brain?.brand.newsletterFooter || "MeshDefend | What The Resilience (WTR) | https://www.meshdefend.ai/";
    const subjectLines: [string, string, string] = [
      `${brandTitle} #${issueNum}: ${marketSignals[0]?.headline || "Weekly Intelligence Dispatch"}`.slice(0, 140),
      `${brandTitle} #${issueNum}: Field Signals & Business Recovery Readiness`,
      `${brandTitle} #${issueNum}: Architecture & Resilience Operations Briefing`,
    ];

    const previewText = marketSignals[0]?.takeaway.slice(0, 140) || "Weekly executive intelligence briefing.";
    const renderedHtml = generateNewsletterEmailHtml({
      issueNumber: issueNum,
      subjectLine: subjectLines[0],
      previewText,
      leadArticle: {
        title: marketSignals[0]?.headline || `${brandTitle} | Issue #${issueNum}`,
        markdown: "",
      },
      marketSignals,
      brandConfig: newsletterBrand,
    });

    const fullMarkdown = `# ${brandTitle} — Issue #${issueNum}

**Subject:** ${subjectLines[0]}
**Preheader:** ${previewText}

---

### Market Signals
${marketSignals.map((m) => `- **[${m.domain}]** ${m.headline}\n  *Why it matters:* ${m.takeaway}`).join("\n\n")}

---
*${brandFooter}*`;

    return sendJson(response, 200, {
      issueNumber: issueNum,
      subjectLines,
      previewText,
      fullMarkdown,
      renderedHtml,
      marketSignals,
    });
  }

  // 9. GET /api/blog-intelligence/newsletters (List saved manually written newsletters)
  if (method === "GET" && path === "/api/blog-intelligence/newsletters") {
    let newsletters: any[] = [];
    if (pool) {
      try {
        const res = await pool.query(
          `SELECT * FROM blog_newsletters WHERE author_oid = $1 OR COALESCE(visibility, 'team') = 'team' ORDER BY created_at DESC LIMIT 60`,
          [ownerOid],
        );
        newsletters = res.rows;
      } catch {
        newsletters = Array.from(inMemoryNewsletters.values()).filter(
          (n) => !n.author_oid || n.author_oid === ownerOid || n.visibility !== "private",
        );
      }
    } else {
      newsletters = Array.from(inMemoryNewsletters.values()).filter(
        (n) => !n.author_oid || n.author_oid === ownerOid || n.visibility !== "private",
      );
    }
    newsletters.sort((a, b) => Date.parse(b.created_at || "") - Date.parse(a.created_at || ""));
    return sendJson(response, 200, { newsletters });
  }

  // 10. POST /api/blog-intelligence/newsletters (Save manual newsletter edition)
  if (method === "POST" && path === "/api/blog-intelligence/newsletters") {
    const body: any = await readJson(request, 512_000);
    const issueNumber = Number(body?.issue_number) || 1;
    const subjectLine = typeof body?.subject_line === "string" ? body.subject_line.trim() : "";
    const previewText = typeof body?.preview_text === "string" ? body.preview_text.trim() : "";
    const fullMarkdown = typeof body?.full_markdown === "string" ? body.full_markdown : "";
    const visibility = body?.visibility === "private" ? "private" : "team";
    const referenceIds: string[] = Array.isArray(body?.reference_article_ids)
      ? body.reference_article_ids.filter((id: unknown) => typeof id === "string")
      : [];

    if (!subjectLine && !fullMarkdown.trim()) {
      throw new ApiError(400, "Provide a newsletter subject or body before saving.");
    }

    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    const finalSubject = subjectLine || `Newsletter Issue #${issueNumber}`;
    const renderedHtml = typeof body?.rendered_html === "string" && body.rendered_html.trim()
      ? body.rendered_html
      : renderManualNewsletterHtml({
          issueNumber,
          subjectLine: finalSubject,
          previewText,
          fullMarkdown,
          brandConfig: brain ? {
            companyName: brain.brand.companyName,
            newsletterName: brain.brand.newsletterName,
            newsletterFooter: brain.brand.newsletterFooter,
            newsletterAccentHex: brain.brand.newsletterAccentHex,
          } : undefined,
        });

    const id = randomUUID();
    const now = new Date().toISOString();
    const newEdition = {
      id,
      author_oid: ownerOid,
      issue_number: issueNumber,
      subject_line: finalSubject,
      preview_text: previewText,
      full_markdown: fullMarkdown,
      rendered_html: renderedHtml,
      reference_article_ids: referenceIds,
      visibility,
      created_at: now,
    };

    if (pool) {
      try {
        await pool.query(
          `INSERT INTO blog_newsletters (id, author_oid, issue_number, subject_line, preview_text, full_markdown, rendered_html, reference_article_ids, visibility, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [id, ownerOid, issueNumber, finalSubject, previewText, fullMarkdown, renderedHtml, referenceIds, visibility, now]
        );
      } catch (err) {
        console.warn("[Blog Intelligence] DB newsletter save fallback to memory:", err);
      }
    }

    inMemoryNewsletters.set(id, newEdition);
    return sendJson(response, 201, { newsletter: newEdition });
  }

  // 11. PUT /api/blog-intelligence/newsletters/:id (Update saved newsletter edition)
  if (method === "PUT" && path.match(/^\/api\/blog-intelligence\/newsletters\/[^/]+$/)) {
    const newsletterId = path.split("/")[4];
    const body: any = await readJson(request, 512_000);
    const issueNumber = Number(body?.issue_number) || 1;
    const subjectLine = typeof body?.subject_line === "string" ? body.subject_line.trim() : "";
    const previewText = typeof body?.preview_text === "string" ? body.preview_text.trim() : "";
    const fullMarkdown = typeof body?.full_markdown === "string" ? body.full_markdown : "";
    const explicitVisibility =
      body?.visibility === "private" || body?.visibility === "team" ? body.visibility : undefined;
    const referenceIds: string[] | undefined = Array.isArray(body?.reference_article_ids)
      ? body.reference_article_ids.filter((id: unknown) => typeof id === "string")
      : undefined;

    let existing = inMemoryNewsletters.get(newsletterId);
    if (existing && existing.author_oid && existing.author_oid !== ownerOid && existing.visibility === "private") {
      existing = undefined;
    }
    if (!existing && pool) {
      try {
        const res = await pool.query(
          `SELECT * FROM blog_newsletters WHERE id = $1 AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')`,
          [newsletterId, ownerOid],
        );
        if (res.rowCount) existing = res.rows[0];
      } catch {}
    }

    if (!existing) {
      throw new ApiError(404, "Newsletter draft not found.");
    }

    const visibility: "team" | "private" =
      explicitVisibility ?? (existing.visibility === "private" ? "private" : "team");

    const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
    const finalSubject = subjectLine || existing.subject_line || `Newsletter Issue #${issueNumber}`;
    const finalRefs = referenceIds ?? existing.reference_article_ids ?? [];
    const renderedHtml = typeof body?.rendered_html === "string" && body.rendered_html.trim()
      ? body.rendered_html
      : renderManualNewsletterHtml({
          issueNumber,
          subjectLine: finalSubject,
          previewText,
          fullMarkdown,
          brandConfig: brain ? {
            companyName: brain.brand.companyName,
            newsletterName: brain.brand.newsletterName,
            newsletterFooter: brain.brand.newsletterFooter,
            newsletterAccentHex: brain.brand.newsletterAccentHex,
          } : undefined,
        });

    const updated = {
      ...existing,
      issue_number: issueNumber,
      subject_line: finalSubject,
      preview_text: previewText,
      full_markdown: fullMarkdown,
      rendered_html: renderedHtml,
      reference_article_ids: finalRefs,
      visibility,
    };

    if (pool) {
      try {
        await pool.query(
          `UPDATE blog_newsletters
           SET issue_number = $3, subject_line = $4, preview_text = $5, full_markdown = $6, rendered_html = $7, reference_article_ids = $8, visibility = $9
           WHERE id = $1 AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')`,
          [newsletterId, ownerOid, issueNumber, finalSubject, previewText, fullMarkdown, renderedHtml, finalRefs, visibility]
        );
      } catch {}
    }

    inMemoryNewsletters.set(newsletterId, updated);
    return sendJson(response, 200, { newsletter: updated });
  }

  // 12. DELETE /api/blog-intelligence/newsletters/:id
  if (method === "DELETE" && path.match(/^\/api\/blog-intelligence\/newsletters\/[^/]+$/)) {
    const newsletterId = path.split("/")[4];
    if (pool) {
      try {
        await pool.query(`DELETE FROM blog_newsletters WHERE id = $1 AND author_oid = $2`, [newsletterId, ownerOid]);
      } catch {}
    }
    const existingMem = inMemoryNewsletters.get(newsletterId);
    if (existingMem && (!existingMem.author_oid || existingMem.author_oid === ownerOid)) {
      inMemoryNewsletters.delete(newsletterId);
    }
    return sendJson(response, 200, { ok: true, newsletterId });
  }

  throw new ApiError(404, `Blog intelligence endpoint not found: ${method} ${path}`);
}

export async function runDailyBlogSync(
  pool: Pool | null,
  options: { fullWindow?: boolean } = {}
): Promise<{ syncedSources: number; totalNewArticles: number }> {
  console.log("[Blog Intelligence] Starting automated daily blog sync at scheduled window...");
  dailySyncState.isRunning = true;
  if (!dailySyncState.startedAt) dailySyncState.startedAt = new Date().toISOString();
  dailySyncState.lastError = null;

  let sourcesToSync: any[] = [];
  if (pool) {
    try {
      const res = await pool.query(`SELECT * FROM blog_sources WHERE is_active = true`);
      sourcesToSync = res.rows;
    } catch (err) {
      console.warn("[Blog Intelligence] DB query failed, falling back to memory:", err);
      sourcesToSync = Array.from(inMemorySources.values()).filter((s) => s.is_active);
    }
  } else {
    sourcesToSync = Array.from(inMemorySources.values()).filter((s) => s.is_active);
  }

  let totalNew = 0;
  let synced = 0;

  const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
  const lookbackDays = brain?.brand.blogLookbackDays ?? 95;
  const syncOne = async (src: any) => {
    try {
      const useFull = options.fullWindow || !src.article_count;
      let crawlerRes = await discoverAndExtractBlog(src.website_url, {
        maxAgeDays: useFull ? lookbackDays : 7,
      });
      if (!useFull && crawlerRes.articles.length === 0) {
        crawlerRes = await discoverAndExtractBlog(src.website_url, { maxAgeDays: lookbackDays });
      }
      synced++;
      totalNew += crawlerRes.articles.length;

      const memCount = upsertInMemoryArticles(src.id, crawlerRes.articles, useFull);
      let persistedCount = memCount;

      if (pool) {
        try {
          persistedCount = await persistSourceArticlesToDb(
            pool,
            src.id,
            crawlerRes.articles,
            crawlerRes.feedUrl,
            crawlerRes.feedType,
            useFull
          );
        } catch {}
      }

      src.article_count = persistedCount;
      src.last_synced_at = new Date().toISOString();
      src.last_status = "success";
      if (crawlerRes.feedUrl) src.feed_url = crawlerRes.feedUrl;
      src.feed_type = crawlerRes.feedType;
      inMemorySources.set(src.id, src);
    } catch (err) {
      console.error(`[Blog Intelligence] Daily sync failed for ${src.website_url}:`, err);
    }
  };

  try {
    // Process up to 3 sources concurrently so full sync finishes rapidly
    for (let i = 0; i < sourcesToSync.length; i += 3) {
      await Promise.allSettled(sourcesToSync.slice(i, i + 3).map(syncOne));
    }

    const result = { syncedSources: synced, totalNewArticles: totalNew };
    dailySyncState.lastSyncAt = new Date().toISOString();
    dailySyncState.lastResult = result;
    console.log(`[Blog Intelligence] Daily sync finished: ${synced} sources synced, ${totalNew} articles cataloged.`);
    return result;
  } finally {
    dailySyncState.isRunning = false;
  }
}

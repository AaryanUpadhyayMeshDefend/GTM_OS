import type { Pool } from "pg";
import { textSearchQuery } from "../lib/agents/retrieval.js";

export type KnowledgeDomain =
  | "blogs"
  | "created_blogs"
  | "newsletters"
  | "linkedin"
  | "people"
  | "founder_truth"
  | "linkedin_drafts"
  | "incidents";

export type TrustTier =
  | "verified_internal"
  | "author_work"
  | "external_blog"
  | "external_social";

export type UnifiedKnowledgeHit = {
  entityType: KnowledgeDomain;
  entityId: string;
  trustTier: TrustTier;
  title: string;
  sourceLabel: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  score: number;
};

export type WorkspaceTelemetry = {
  crawledBlogSources: number;
  crawledBlogArticles: number;
  savedBlogArticles: number;
  createdBlogDrafts: number;
  createdNewsletters: number;
  linkedinFeedPosts: number;
  linkedinSavedPosts: number;
  peopleTargets: number;
  peoplePosts: number;
  founderKnowledgeChunks: number;
  filledMemoryDocs: number;
  linkedinDraftsApproved: number;
  latestPeopleRunStatus: string | null;
  latestBlogSyncAt: string | null;
};

export const allKnowledgeDomains: KnowledgeDomain[] = [
  "blogs",
  "created_blogs",
  "newsletters",
  "linkedin",
  "people",
  "founder_truth",
  "linkedin_drafts",
  "incidents",
];

export function normalizeScopes(raw?: string[]): KnowledgeDomain[] {
  if (!raw || raw.length === 0 || raw.includes("all")) {
    return allKnowledgeDomains;
  }
  const allowed = new Set<KnowledgeDomain>(allKnowledgeDomains);
  const picked = raw.filter((s): s is KnowledgeDomain => allowed.has(s as KnowledgeDomain));
  return picked.length > 0 ? picked : allKnowledgeDomains;
}

/**
 * Single-connection atomic federated retrieval across all MeshDefend knowledge domains.
 * Prevents PgPool (max: 6) starvation while enforcing strict owner_oid isolation on personal records
 * and explicit trustTier boundaries so competitor claims never mix with MeshDefend internal truth.
 */
export async function queryUnifiedKnowledge(
  pool: Pool | undefined,
  ownerOid: string,
  rawQuery: string,
  options?: { scopes?: string[]; limit?: number; maxSnippetChars?: number },
): Promise<UnifiedKnowledgeHit[]> {
  if (!pool) return [];
  const scopes = normalizeScopes(options?.scopes);
  const limit = Math.min(24, Math.max(4, options?.limit ?? 14));
  const snippetCap = Math.min(900, Math.max(200, options?.maxSnippetChars ?? 460));
  const query = rawQuery.trim();
  const hasTerms = query.replace(/[^\p{L}\p{N}]+/gu, " ").trim().length >= 3;

  const metaStopwordRegex =
    "\\m(summarize|summarise|summary|overview|themes?|topics?|trends?|biggest|major|top|key|recent|latest|monitored|monitor|monitoring|tracked|track|competitors?|blogs?|articles?|posts?|linkedin|signals?|compare|comparison|versus|vs|across|between|our|their|what|show|tell|give|list|analyze|analyse|current|active|talk|does|mention|say|says|discuss|everything|happening)\\M";
  const cleanedRawSql = `trim(regexp_replace(regexp_replace($1::text, '${metaStopwordRegex}', ' ', 'gi'), '\\s+', ' ', 'g'))`;
  const tsClause = hasTerms
    ? `NULLIF(${textSearchQuery(cleanedRawSql)}, ''::tsquery)`
    : "NULL::tsquery";

  const sql = `
    WITH q AS (
      SELECT
        $1::text AS raw_text,
        $2::text AS owner_oid,
        $3::text[] AS scopes,
        $4::integer AS snippet_cap,
        ${tsClause} AS fts_or,
        NULLIF(plainto_tsquery('simple', ${cleanedRawSql}), ''::tsquery) AS fts_sim,
        ($1::text ~* '(blog|blogs|article|articles|competitor|competitors|commvault|rubrik|dell|rss|crawled)') AS focus_blogs,
        ($1::text ~* '(linkedin|signal|signals|social|watchlist|corpus|people|executive|exec|feed)') AS focus_linkedin,
        ($1::text ~* '(meshdefend|founder|internal|knowledge|rule|framework|draft|newsletter|created)') AS focus_internal,
        ($1::text ~* '(summar|overview|theme|trend|topic|biggest|major|compare|comparison|\\yvs\\y|versus|across|what are)') AS is_overview
    ),
    combined AS (
      -- 1. Verified Internal Truth (Tejas knowledge base + filled workspace memory)
      SELECT
        'founder_truth'::text AS entity_type,
        ('kb:' || tk.id::text) AS entity_id,
        CASE
          WHEN tk.metadata->>'source_kind' = 'tejas_public_linkedin_post' THEN 'author_work'
          WHEN tk.claim_type = 'external_source' THEN 'external_blog'
          ELSE 'verified_internal'
        END::text AS trust_tier,
        COALESCE(tk.metadata->>'doc_title', tk.source_file)::text AS title,
        CASE
          WHEN tk.metadata->>'source_kind' = 'tejas_public_linkedin_post' THEN 'Tejas Past LinkedIn Post'
          WHEN tk.metadata->>'source_kind' = 'company_knowledge_upload' THEN 'MeshDefend Company Docs'
          ELSE ('MeshDefend Knowledge (' || tk.claim_type || ')')
        END::text AS source_label,
        CASE
          WHEN NULLIF(COALESCE(tk.metadata->>'source_url', ''), '') IS NOT NULL THEN tk.metadata->>'source_url'
          WHEN tk.metadata->>'source_kind' = 'company_knowledge_upload' THEN '/social-intelligence/tools?tab=memory'
          ELSE ''
        END::text AS url,
        left(tk.content, q.snippet_cap) AS snippet,
        tk.updated_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', tk.content) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', tk.content), q.fts_or) * 2.2
            ELSE 0.08 END
          + CASE WHEN tk.claim_type IN ('approved_claim', 'positioning') THEN 0.35 ELSE 0.0 END
        )::double precision AS score
      FROM tejas_knowledge_base tk, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND tk.claim_type <> 'voice_rule'
        AND (tk.metadata->>'owner_oid' IS NULL OR tk.metadata->>'owner_oid' IN ('workspace', 'local-preview', q.owner_oid))

      UNION ALL

      -- 1b. Dynamic Custom Workspace Knowledge Docs (always_core / rag_search; competitor_battlecard maps strictly to external_blog)
      SELECT
        'founder_truth'::text AS entity_type,
        ('wdoc:' || kd.id::text) AS entity_id,
        CASE
          WHEN kd.category = 'competitor_battlecard' OR kd.trust_tier = 'external_blog' THEN 'external_blog'
          WHEN kd.trust_tier = 'author_work' THEN 'author_work'
          ELSE 'verified_internal'
        END::text AS trust_tier,
        kd.title AS title,
        ('Knowledge Doc · ' || replace(kd.category, '_', ' '))::text AS source_label,
        '/social-intelligence/tools?tab=memory'::text AS url,
        left(kd.content_markdown, q.snippet_cap) AS snippet,
        kd.updated_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(kd.title,'') || ' ' || coalesce(kd.content_markdown,'')) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', coalesce(kd.title,'') || ' ' || coalesce(kd.content_markdown,'')), q.fts_or) * 2.5
            ELSE 0.22 END
          + CASE WHEN kd.inject_mode = 'always_core' THEN 0.25 ELSE 0.0 END
        )::double precision AS score
      FROM workspace_knowledge_docs kd, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND kd.owner_oid IN ('workspace', 'local-preview', q.owner_oid)
        AND kd.is_active = true
        AND kd.inject_mode <> 'disabled'
        AND length(trim(kd.content_markdown)) > 0

      UNION ALL

      SELECT
        'founder_truth'::text AS entity_type,
        ('mem:' || lm.path) AS entity_id,
        'verified_internal'::text AS trust_tier,
        lm.path AS title,
        'Founder Story / Voice Memory'::text AS source_label,
        ''::text AS url,
        left(lm.content, q.snippet_cap) AS snippet,
        lm.updated_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', lm.content) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', lm.content), q.fts_or) * 2.4
            ELSE 0.25 END
        )::double precision AS score
      FROM linkedin_skill_memory lm, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND lm.owner_oid IN ('workspace', 'local-preview', q.owner_oid)
        AND lm.content ~* '(^|\\n)\\s*-?\\s*filled:\\s*yes\\b'

      UNION ALL

      -- 2. User-Created Blogs & Newsletters & LinkedIn Drafts (owner_oid isolated)
      SELECT
        'created_blogs'::text AS entity_type,
        bd.id AS entity_id,
        'author_work'::text AS trust_tier,
        bd.title AS title,
        ('Created Blog Draft v' || bd.version::text)::text AS source_label,
        '/blog-intelligence/create-blog'::text AS url,
        left(COALESCE(NULLIF(bd.markdown_content, ''), bd.user_prompt), q.snippet_cap) AS snippet,
        bd.updated_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(bd.title,'') || ' ' || coalesce(bd.markdown_content,'')) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', coalesce(bd.title,'') || ' ' || coalesce(bd.markdown_content,'')), q.fts_or) * 2.1
            ELSE 0.18 END
        )::double precision AS score
      FROM blog_drafts bd, q
      WHERE 'created_blogs' = ANY(q.scopes)
        AND bd.author_oid = q.owner_oid

      UNION ALL

      SELECT
        'newsletters'::text AS entity_type,
        bn.id AS entity_id,
        'author_work'::text AS trust_tier,
        ('#' || bn.issue_number::text || ' ' || bn.subject_line)::text AS title,
        'Created Newsletter Edition'::text AS source_label,
        '/blog-intelligence/create-newsletter'::text AS url,
        left(COALESCE(NULLIF(bn.full_markdown, ''), bn.preview_text), q.snippet_cap) AS snippet,
        bn.created_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(bn.subject_line,'') || ' ' || coalesce(bn.full_markdown,'')) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', coalesce(bn.subject_line,'') || ' ' || coalesce(bn.full_markdown,'')), q.fts_or) * 1.9
            ELSE 0.14 END
        )::double precision AS score
      FROM blog_newsletters bn, q
      WHERE 'newsletters' = ANY(q.scopes)
        AND bn.author_oid = q.owner_oid

      UNION ALL

      SELECT
        'linkedin_drafts'::text AS entity_type,
        gd.id::text AS entity_id,
        'author_work'::text AS trust_tier,
        COALESCE(NULLIF(left(gd.user_prompt, 80), ''), 'LinkedIn Studio Draft')::text AS title,
        ('LinkedIn Draft (' || gd.status || ')')::text AS source_label,
        '/social-intelligence/create-post'::text AS url,
        left(COALESCE(gd.edited_text, gd.draft_text), q.snippet_cap) AS snippet,
        COALESCE(gd.approved_at, gd.created_at) AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(gd.edited_text, gd.draft_text)) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', coalesce(gd.edited_text, gd.draft_text)), q.fts_or) * 1.8
            ELSE 0.12 END
          + CASE WHEN gd.status = 'approved' THEN 0.25 ELSE 0.0 END
        )::double precision AS score
      FROM generated_drafts gd, q
      WHERE 'linkedin_drafts' = ANY(q.scopes)
        AND gd.owner_oid = q.owner_oid

      UNION ALL

      -- 3. Crawled Competitor & Industry Blogs (all recent crawled articles + saved bookmarks)
      SELECT
        'blogs'::text AS entity_type,
        ba.id AS entity_id,
        'external_blog'::text AS trust_tier,
        ba.title AS title,
        (ba.domain || CASE WHEN ba.is_saved THEN ' · Saved' ELSE '' END)::text AS source_label,
        ba.canonical_url AS url,
        left(
          CASE WHEN COALESCE(ba.saved_notes, '') <> '' THEN ('[Notes: ' || left(ba.saved_notes, 120) || '] ' || COALESCE(NULLIF(ba.summary, ''), NULLIF(ba.content_markdown, ''), ba.title))
               ELSE COALESCE(NULLIF(ba.summary, ''), NULLIF(ba.content_markdown, ''), ba.title) END,
          q.snippet_cap
        ) AS snippet,
        ba.published_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND ba.tsv @@ q.fts_or
            THEN ts_rank(ba.tsv, q.fts_or) * 1.7 + 1.0
            ELSE 0.06 END
          + CASE WHEN ba.is_saved THEN 0.30 ELSE 0.0 END
        )::double precision AS score
      FROM blog_articles ba, q
      WHERE 'blogs' = ANY(q.scopes)
        AND ba.published_at >= NOW() - INTERVAL '95 days'

      UNION ALL

      -- 4. LinkedIn Watchlist & Saved Feed Posts
      SELECT
        'linkedin'::text AS entity_type,
        sp.post_id AS entity_id,
        'external_social'::text AS trust_tier,
        left(regexp_replace(sp.post_text, E'[\\r\\n]+', ' ', 'g'), 95)::text AS title,
        (sp.author || ' (LinkedIn · ' || COALESCE(NULLIF(sp.keyword, ''), 'Watchlist') || ')')::text AS source_label,
        sp.post_url AS url,
        left(sp.post_text, q.snippet_cap) AS snippet,
        sp.published_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND sp.search_document @@ q.fts_or
            THEN ts_rank(sp.search_document, q.fts_or) * 1.6 + 1.0
            WHEN q.fts_or IS NOT NULL AND to_tsvector('english', left(sp.post_text, 1500)) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', left(sp.post_text, 1500)), q.fts_or) * 1.2 + 1.0
            ELSE 0.055 END
        )::double precision AS score
      FROM social_linkedin_posts sp, q
      WHERE 'linkedin' = ANY(q.scopes)

      UNION ALL

      -- 4b. LinkedIn Relevant & Founder Corpus Posts
      SELECT
        'linkedin'::text AS entity_type,
        ('corpus-' || lpc.id::text) AS entity_id,
        'external_social'::text AS trust_tier,
        left(regexp_replace(COALESCE(lpc.raw_text, ''), E'[\\r\\n]+', ' ', 'g'), 95)::text AS title,
        (
          COALESCE(NULLIF(lpc.author_name, ''), NULLIF(lpc.author_username, ''), 'LinkedIn')
          || CASE WHEN lpc.is_founder THEN ' (Founder Signal' ELSE ' (LinkedIn Corpus' END
          || COALESCE(' · ' || NULLIF(lpc.topic_cluster, ''), '')
          || ')'
        )::text AS source_label,
        COALESCE(lpc.url, '')::text AS url,
        left(COALESCE(lpc.raw_text, ''), q.snippet_cap) AS snippet,
        lpc.posted_at AS published_at,
        (
          CASE
            WHEN q.fts_or IS NOT NULL
              AND to_tsvector('english', left(COALESCE(lpc.raw_text, '') || ' ' || COALESCE(lpc.topic_cluster, '') || ' ' || COALESCE(lpc.author_name, ''), 1500)) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', left(COALESCE(lpc.raw_text, ''), 1500)), q.fts_or) * 1.5 + 1.0
            ELSE 0.05
          END
          + CASE WHEN lpc.is_founder THEN 0.035 ELSE 0.0 END
        )::double precision AS score
      FROM linkedin_posts_corpus lpc, q
      WHERE 'linkedin' = ANY(q.scopes)
        AND lpc.is_relevant = TRUE
        AND lpc.posted_at >= NOW() - INTERVAL '95 days'

      UNION ALL

      -- 5. People Tracker Monitored Executives
      SELECT
        'people'::text AS entity_type,
        (pt.profile_url || '::' || pt.post_id) AS entity_id,
        'external_social'::text AS trust_tier,
        left(regexp_replace(pt.text, E'[\\r\\n]+', ' ', 'g'), 95)::text AS title,
        (pt.author_name || ' (' || COALESCE(NULLIF(pt.topic, ''), 'Executive') || ')')::text AS source_label,
        pt.post_url AS url,
        left(pt.text, q.snippet_cap) AS snippet,
        pt.posted_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', pt.text || ' ' || pt.author_name) @@ q.fts_or
            THEN ts_rank(to_tsvector('english', pt.text || ' ' || pt.author_name), q.fts_or) * 1.6
            ELSE 0.07 END
        )::double precision AS score
      FROM people_tracker_posts pt
      JOIN people_tracker_targets tgt USING (profile_url)
      CROSS JOIN q
      WHERE 'people' = ANY(q.scopes)
        AND tgt.active = true

      UNION ALL

      -- 6. Clustered Cyber Incidents, Exploited Vulns & Advisories
      SELECT
        'incidents'::text AS entity_type,
        ci.id AS entity_id,
        'external_social'::text AS trust_tier,
        (ci.victim || ': ' || ci.title)::text AS title,
        ('Cyber Incident (' || upper(ci.severity) || ' · ' || ci.attack_type || ' · ' || ci.country || ')')::text AS source_label,
        '/cyber-incidents'::text AS url,
        left(
          ci.summary || ' [' || ci.kind || ', ' || ci.sector || ', ' || ci.source_count::text || ' source(s), reported ' || to_char(ci.reported_date, 'YYYY-MM-DD') || ']',
          q.snippet_cap
        ) AS snippet,
        COALESCE(ci.last_seen_at, ci.first_seen_at) AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND ci.tsv @@ q.fts_or
            THEN ts_rank(ci.tsv, q.fts_or) * 1.8 + 1.1
            ELSE 0.065 END
          + CASE ci.severity WHEN 'critical' THEN 0.25 WHEN 'high' THEN 0.15 ELSE 0.0 END
          + least(0.20, ci.source_count * 0.04)
        )::double precision AS score
      FROM cyber_incidents ci, q
      WHERE 'incidents' = ANY(q.scopes)
        AND ci.triage_status <> 'dismissed'
        AND ci.first_seen_at >= NOW() - INTERVAL '95 days'
    ),
    filtered AS (
      SELECT
        c.*,
        CASE
          WHEN c.entity_type = 'blogs' THEN split_part(c.source_label, ' ', 1)
          WHEN c.entity_type = 'incidents' THEN c.entity_id
          WHEN c.entity_type = 'linkedin' AND c.source_label LIKE '%(Founder Signal%' THEN 'founder:' || split_part(c.source_label, ' (', 1)
          WHEN c.entity_type = 'linkedin' AND c.source_label LIKE '%(LinkedIn · %' THEN 'watchlist:' || split_part(split_part(c.source_label, '· ', 2), ')', 1)
          WHEN c.entity_type = 'linkedin' AND c.source_label LIKE '%(LinkedIn Corpus%' THEN 'corpus:' || COALESCE(NULLIF(split_part(split_part(c.source_label, '· ', 2), ')', 1), ''), split_part(c.source_label, ' (', 1))
          WHEN c.entity_type = 'linkedin' THEN split_part(c.source_label, ' (', 1)
          WHEN c.entity_type = 'founder_truth' THEN left(c.title, 60)
          ELSE c.source_label
        END AS source_bucket,
        CASE
          WHEN (SELECT q.fts_or IS NULL FROM q) THEN FALSE
          WHEN c.score >= 0.85 THEN TRUE
          ELSE to_tsvector('english', left(COALESCE(c.title, '') || ' ' || COALESCE(c.snippet, '') || ' ' || COALESCE(c.source_label, ''), 600))
            @@ (SELECT q.fts_or FROM q)
        END AS is_fts_hit
      FROM combined c
      WHERE c.title <> ''
        AND c.snippet <> ''
        AND c.title !~* 'not provided by the scraper'
        AND c.snippet !~* 'not provided by the scraper'
    ),
    deduped AS (
      SELECT DISTINCT ON (
        CASE WHEN entity_type IN ('linkedin', 'people') THEN 'social' ELSE entity_type END,
        left(lower(regexp_replace(snippet, '\s+', ' ', 'g')), 90)
      )
        *
      FROM filtered
      ORDER BY
        CASE WHEN entity_type IN ('linkedin', 'people') THEN 'social' ELSE entity_type END,
        left(lower(regexp_replace(snippet, '\s+', ' ', 'g')), 90),
        CASE entity_type WHEN 'founder_truth' THEN 0 WHEN 'blogs' THEN 1 WHEN 'people' THEN 2 WHEN 'linkedin' THEN 3 ELSE 4 END ASC,
        is_fts_hit DESC,
        score DESC,
        published_at DESC NULLS LAST
    ),
    source_ranked AS (
      SELECT
        d.*,
        ROW_NUMBER() OVER (
          PARTITION BY d.entity_type, d.source_bucket
          ORDER BY d.is_fts_hit DESC, d.score DESC, d.published_at DESC NULLS LAST
        ) AS source_rank
      FROM deduped d
    ),
    domain_ranked AS (
      SELECT
        sr.*,
        ROW_NUMBER() OVER (
          PARTITION BY sr.entity_type
          ORDER BY sr.is_fts_hit DESC, sr.source_rank ASC, sr.score DESC, sr.published_at DESC NULLS LAST
        ) AS domain_rank
      FROM source_ranked sr
    ),
    quota_ranked AS (
      SELECT
        dr.*,
        CASE
          WHEN cardinality(q.scopes) <= 1 THEN 0
          WHEN q.fts_or IS NOT NULL AND NOT q.is_overview AND NOT q.focus_blogs AND NOT q.focus_linkedin THEN
            CASE
              WHEN dr.is_fts_hit AND (
                (dr.entity_type = 'founder_truth' AND dr.domain_rank <= 8)
                OR (dr.entity_type IN ('created_blogs', 'newsletters') AND dr.domain_rank <= 4)
                OR (dr.entity_type IN ('blogs', 'linkedin', 'people', 'incidents') AND dr.domain_rank <= 4)
                OR (dr.entity_type = 'linkedin_drafts' AND dr.domain_rank <= 2)
              ) THEN 0
              WHEN dr.is_fts_hit THEN 1
              WHEN dr.domain_rank <= 2 THEN 2
              ELSE 3
            END
          WHEN q.focus_blogs AND NOT q.focus_linkedin THEN
            CASE
              WHEN dr.entity_type = 'blogs' AND dr.domain_rank <= 10 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 2 THEN 1
              WHEN dr.entity_type IN ('linkedin', 'people', 'created_blogs', 'newsletters') AND dr.domain_rank <= 2 THEN 1
              ELSE 3
            END
          WHEN q.focus_linkedin AND NOT q.focus_blogs THEN
            CASE
              WHEN dr.entity_type = 'linkedin' AND dr.domain_rank <= 8 THEN 0
              WHEN dr.entity_type = 'people' AND dr.domain_rank <= 4 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 2 THEN 1
              WHEN dr.entity_type IN ('blogs', 'linkedin_drafts', 'newsletters') AND dr.domain_rank <= 1 THEN 1
              ELSE 3
            END
          WHEN (q.focus_blogs AND q.focus_linkedin) OR q.is_overview THEN
            CASE
              WHEN dr.entity_type = 'blogs' AND dr.domain_rank <= 6 THEN 0
              WHEN dr.entity_type = 'linkedin' AND dr.domain_rank <= 5 THEN 0
              WHEN dr.entity_type = 'people' AND dr.domain_rank <= 3 THEN 0
              WHEN dr.entity_type = 'incidents' AND dr.domain_rank <= 4 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= CASE WHEN q.focus_internal OR NOT (q.focus_blogs OR q.focus_linkedin) THEN 4 ELSE 2 END THEN 1
              WHEN dr.entity_type IN ('created_blogs', 'newsletters', 'linkedin_drafts') AND dr.domain_rank <= 1 THEN 1
              ELSE 3
            END
          ELSE
            CASE WHEN dr.domain_rank <= 3 THEN 0 ELSE 2 END
        END AS priority_tier,
        (q.is_overview OR q.focus_blogs OR q.focus_linkedin) AS prefer_interleave
      FROM domain_ranked dr, q
    )
    SELECT
      entity_type,
      entity_id,
      trust_tier,
      title,
      source_label,
      url,
      snippet,
      to_char(published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS published_at,
      score
    FROM quota_ranked
    ORDER BY
      priority_tier ASC,
      is_fts_hit DESC,
      CASE WHEN prefer_interleave THEN domain_rank ELSE 0 END ASC,
      score DESC,
      published_at DESC NULLS LAST
    LIMIT $5
  `;

  const result = await pool.query<{
    entity_type: KnowledgeDomain;
    entity_id: string;
    trust_tier: TrustTier;
    title: string;
    source_label: string;
    url: string;
    snippet: string;
    published_at: string | null;
    score: number;
  }>(sql, [query, ownerOid, scopes, snippetCap, limit]);

  return result.rows.map((r) => ({
    entityType: r.entity_type,
    entityId: r.entity_id,
    trustTier: r.trust_tier,
    title: r.title,
    sourceLabel: r.source_label,
    url: r.url || "",
    snippet: r.snippet,
    publishedAt: r.published_at,
    score: Number(r.score) || 0,
  }));
}

export async function getWorkspaceTelemetry(
  pool: Pool | undefined,
  ownerOid: string,
): Promise<WorkspaceTelemetry> {
  if (!pool) {
    return {
      crawledBlogSources: 0,
      crawledBlogArticles: 0,
      savedBlogArticles: 0,
      createdBlogDrafts: 0,
      createdNewsletters: 0,
      linkedinFeedPosts: 0,
      linkedinSavedPosts: 0,
      peopleTargets: 0,
      peoplePosts: 0,
      founderKnowledgeChunks: 0,
      filledMemoryDocs: 0,
      linkedinDraftsApproved: 0,
      latestPeopleRunStatus: null,
      latestBlogSyncAt: null,
    };
  }

  const sql = `
    SELECT
      (SELECT count(*)::int FROM blog_sources WHERE is_active = true) AS crawled_blog_sources,
      (SELECT count(*)::int FROM blog_articles WHERE published_at >= NOW() - INTERVAL '95 days') AS crawled_blog_articles,
      (SELECT count(*)::int FROM blog_articles WHERE is_saved = true) AS saved_blog_articles,
      (SELECT count(*)::int FROM blog_drafts WHERE author_oid = $1) AS created_blog_drafts,
      (SELECT count(*)::int FROM blog_newsletters WHERE author_oid = $1) AS created_newsletters,
      (SELECT count(*)::int FROM social_linkedin_posts) AS linkedin_feed_posts,
      (SELECT count(*)::int FROM social_linkedin_saved_posts WHERE owner_oid = $1) AS linkedin_saved_posts,
      (SELECT count(*)::int FROM people_tracker_targets WHERE active = true) AS people_targets,
      (SELECT count(*)::int FROM people_tracker_posts) AS people_posts,
      (SELECT count(*)::int FROM tejas_knowledge_base WHERE metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' IN ('workspace', 'local-preview', $1)) AS founder_knowledge_chunks,
      (SELECT (
        (SELECT count(*) FROM workspace_knowledge_docs WHERE owner_oid IN ('workspace', 'local-preview', $1) AND is_active = true AND length(trim(content_markdown)) > 0)
        + (SELECT count(*) FROM linkedin_skill_memory WHERE owner_oid IN ('workspace', 'local-preview', $1) AND content ~* '(^|\\n)\\s*-?\\s*filled:\\s*yes\\b')
      )::int) AS filled_memory_docs,
      (SELECT count(*)::int FROM generated_drafts WHERE owner_oid = $1 AND status = 'approved') AS linkedin_drafts_approved,
      (SELECT status FROM people_tracker_runs ORDER BY created_at DESC LIMIT 1) AS latest_people_run_status,
      (SELECT to_char(MAX(last_synced_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM blog_sources) AS latest_blog_sync_at
  `;

  const row = (await pool.query(sql, [ownerOid])).rows[0] || {};
  return {
    crawledBlogSources: Number(row.crawled_blog_sources ?? 0),
    crawledBlogArticles: Number(row.crawled_blog_articles ?? 0),
    savedBlogArticles: Number(row.saved_blog_articles ?? 0),
    createdBlogDrafts: Number(row.created_blog_drafts ?? 0),
    createdNewsletters: Number(row.created_newsletters ?? 0),
    linkedinFeedPosts: Number(row.linkedin_feed_posts ?? 0),
    linkedinSavedPosts: Number(row.linkedin_saved_posts ?? 0),
    peopleTargets: Number(row.people_targets ?? 0),
    peoplePosts: Number(row.people_posts ?? 0),
    founderKnowledgeChunks: Number(row.founder_knowledge_chunks ?? 0),
    filledMemoryDocs: Number(row.filled_memory_docs ?? 0),
    linkedinDraftsApproved: Number(row.linkedin_drafts_approved ?? 0),
    latestPeopleRunStatus: row.latest_people_run_status ?? null,
    latestBlogSyncAt: row.latest_blog_sync_at ?? null,
  };
}

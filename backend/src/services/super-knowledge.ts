import type { Pool } from "pg";
import { ChatOpenAI } from "@langchain/openai";
import { z } from "zod";
import { textSearchQuery } from "../lib/agents/retrieval.js";
import {
  isEmbeddingConfigured,
  modelFor,
  parseGroqJsonObjectPayload,
  runWithGroqPool,
} from "../lib/llm.js";
import { normalizeCompanyKey } from "../lib/team-outreach.js";

export type KnowledgeDomain =
  | "blogs"
  | "created_blogs"
  | "newsletters"
  | "linkedin"
  | "people"
  | "founder_truth"
  | "linkedin_drafts"
  | "incidents"
  | "rfps"
  | "hiring";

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
  matchReason?: string;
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
  cyberIncidents: number;
  savedIncidents: number;
  rfpOpportunities?: number;
  hiringSignals?: number;
  activeOutreachLocks: number;
  teamCollections: number;
  ragMode: "groq_multi_query_fts" | "hybrid_vector_fts";
  ragSummary: string;
  activeModel: string;
};

export type SearchIntentPlan = {
  dateWindowDays: number;
  savedOnly: boolean;
  severityFocus: "critical" | "high" | null;
  countryCodes: string[];
  entityNeedles: string[];
  writeIntent: boolean;
  needsMacroStats: boolean;
  expandedQueries: string[];
  suggestedScopes: KnowledgeDomain[] | null;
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
  "rfps",
  "hiring",
];

export function normalizeScopes(raw?: string[]): KnowledgeDomain[] {
  if (!raw || raw.length === 0 || raw.includes("all")) {
    return allKnowledgeDomains;
  }
  const allowed = new Set<KnowledgeDomain>(allKnowledgeDomains);
  const picked = raw.filter((s): s is KnowledgeDomain => allowed.has(s as KnowledgeDomain));
  return picked.length > 0 ? picked : allKnowledgeDomains;
}

const COUNTRY_NAME_TO_CODES: Array<[RegExp, string[]]> = [
  [/\b(india|indian)\b/i, ["IN"]],
  [/\b(usa|united states|america|american|u\.s\.)\b/i, ["US"]],
  [/\b(uk|united kingdom|britain|british|england)\b/i, ["UK", "GB"]],
  [/\b(indonesia|indonesian|jakarta)\b/i, ["ID"]],
  [/\b(france|french)\b/i, ["FR"]],
  [/\b(germany|german)\b/i, ["DE"]],
  [/\b(canada|canadian)\b/i, ["CA"]],
  [/\b(australia|australian)\b/i, ["AU"]],
  [/\b(singapore)\b/i, ["SG"]],
  [/\b(japan|japanese)\b/i, ["JP"]],
  [/\b(south korea|korea|korean)\b/i, ["KR"]],
  [/\b(middle east|uae|saudi)\b/i, ["AE", "SA"]],
];

const GENERIC_QUERY_WORDS = new Set([
  "the", "and", "for", "with", "about", "from", "that", "this", "what", "when", "where", "which", "who", "how",
  "are", "was", "were", "have", "has", "should", "could", "would", "can", "you", "our", "their", "them", "they",
  "tell", "show", "give", "find", "list", "check", "compare", "comparison", "summarize", "summarise", "summary",
  "overview", "themes", "topics", "trends", "biggest", "major", "top", "key", "recent", "recently", "latest", "last", "past",
  "today", "yesterday", "week", "month", "days", "year", "cyber", "incident", "incidents", "breach", "breaches",
  "breached", "attack", "attacked", "attacks", "ransomware", "data", "leak", "malware", "phishing", "company",
  "companies", "victim", "victims", "sector", "outreach", "claim", "claimed", "critical", "high", "severity",
  "saved", "bookmarked", "only", "posts", "post", "articles", "article", "blog", "blogs", "competitor", "competitors",
  "linkedin", "signal", "signals", "draft", "drafts", "create", "write", "prepare", "prep", "talking", "points",
  "positioning", "meshdefend", "into", "between", "across", "versus", "india", "indian", "usa", "uk", "there", "any",
  "already", "still", "need", "want", "looking", "please",
  "rfp", "rfps", "rfi", "tender", "tenders", "procurement", "bid", "bids", "solicitation", "rup", "sirup",
]);

/** Deterministic intent, country/entity extractor, time-window, and action classifier. */
export function parseRetrievalIntent(rawQuery: string, scopes: KnowledgeDomain[]): SearchIntentPlan {
  const q = rawQuery.trim();
  const lower = q.toLowerCase();

  let dateWindowDays = 180;
  if (/\b(today|last\s*24\s*h(?:ours?)?|past\s*24\s*h|yesterday)\b/i.test(lower)) {
    dateWindowDays = 2;
  } else if (/\b(this\s*week|last\s*7\s*d(?:ays?)?|past\s*week|weekly)\b/i.test(lower)) {
    dateWindowDays = 7;
  } else if (/\b(last\s*14\s*d(?:ays?)?|2\s*weeks?|fortnight)\b/i.test(lower)) {
    dateWindowDays = 14;
  } else if (/\b(this\s*month|last\s*30\s*d(?:ays?)?|past\s*month)\b/i.test(lower)) {
    dateWindowDays = 30;
  } else if (/\b(last\s*90\s*d(?:ays?)?|quarter|q[1-4])\b/i.test(lower)) {
    dateWindowDays = 95;
  }

  const savedOnly = /\b(bookmarked?|team\s+saved|my\s+saved|saved\s+(?:only|items?|posts?|articles?|incidents?|breaches?|cards?|notes?)|only\s+saved\s+\w+|saved\s+(?:\w+\s+){1,2}(?:posts?|articles?|incidents?|breaches?|items?))\b/i.test(lower);
  const severityFocus = /\bcritical\b/i.test(lower)
    ? "critical"
    : /\bhigh[\s-]*severity\b/i.test(lower)
      ? "high"
      : null;

  const countryCodes: string[] = [];
  for (const [rx, codes] of COUNTRY_NAME_TO_CODES) {
    if (rx.test(q)) {
      for (const c of codes) {
        if (!countryCodes.includes(c)) countryCodes.push(c);
      }
    }
  }

  const rawTokens = q
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3);
  const entityNeedles = [...new Set(
    rawTokens.filter((t) => !GENERIC_QUERY_WORDS.has(t.toLowerCase())),
  )].slice(0, 6);

  const writeIntent =
    /\b(create|draft|write\s+(?:a|an|me|our)|compile|generate|claim\s+(?:outreach|lock|14d)|lock\s+outreach|add\s+(?:to\s+(?:campaign|collection|tracker|rules?)|writing\s+rule|knowledge|memory)|save\s+(?:to|this|memory|doc|incident|post|article|bookmark)|upsert|ban\s+phrase|prefer(?:red)?\s+term|sync\s+blogs?|refresh\s+blogs?|retry\s+people|deep\s+brief|follow[\s-]*up|remind\s+me|snooze)\b/i.test(
      lower,
    );

  const needsMacroStats =
    /\b(how\s+many|count|total|stats|statistics|metrics?|health|status|overview|summar|compare|comparison|versus|vs|across|between|leaderboard|campaigns?|collections?)\b/i.test(
      lower,
    );

  // Domain hints if caller passed "all"
  let suggestedScopes: KnowledgeDomain[] | null = null;
  if (scopes.length === allKnowledgeDomains.length) {
    const hints: KnowledgeDomain[] = [];
    if (/\b(breach|breached|ransomware|incident|incidents|victim|cve|exploit|malware|resoc|attack|attacked|outreach)\b/i.test(lower)) {
      hints.push("incidents");
    }
    if (/\b(rfp|rfps|rfi|tender|tenders|procurement|bid|bids|solicitation|rup|sirup|gem\.gov|sam\.gov|inaproc)\b/i.test(lower)) {
      hints.push("rfps");
    }
    if (/\b(hiring|hire|job|jobs|role|roles|opening|openings|recruit|recruiting|career|ciso|cro|ciro|resilience|continuity|naukri|indeed|glassdoor)\b/i.test(lower)) {
      hints.push("hiring");
    }
    if (/\b(blog|blogs|article|articles|rubrik|commvault|cohesity|veeam|competitor|rss)\b/i.test(lower)) {
      hints.push("blogs");
    }
    if (/\b(linkedin|social|watchlist|corpus)\b/i.test(lower)) hints.push("linkedin");
    if (/\b(people\s*tracker|executive|ciso|leader)\b/i.test(lower)) hints.push("people");
    if (/\b(meshdefend|founder|tejas|ravi|resoc|agent\s*mesh|pmvc|mvc|wtr|readiness|cleanroom|product|battlecard|playbook|story|voice|positioning|knowledge|rule)\b/i.test(lower)) {
      hints.push("founder_truth");
    }
    if (/\b(draft|newsletter|created\s*blog)\b/i.test(lower)) {
      hints.push("created_blogs", "newsletters", "linkedin_drafts");
    }
    const isMultiCompare = /\b(compare|comparison|versus|vs|across|between)\b/i.test(lower);
    if (hints.length > 0 && hints.length <= 3 && !isMultiCompare) {
      suggestedScopes = [...new Set([...hints, "founder_truth"])] as KnowledgeDomain[];
    }
  }

  return {
    dateWindowDays,
    savedOnly,
    severityFocus,
    countryCodes,
    entityNeedles,
    writeIntent,
    needsMacroStats,
    expandedQueries: [q],
    suggestedScopes,
  };
}

const QueryExpandSchema = z.object({
  synonyms: z.array(z.string().min(2).max(40)).max(6),
  entities: z.array(z.string().min(2).max(40)).max(4).optional().default([]),
}).strict();

const expandCache = new Map<string, { at: number; expanded: string }>();

/**
 * Expands user queries with cybersecurity & MeshDefend synonym keywords on a rotated Groq fast lane
 * so pure FTS/trigram retrieval overcomes vocabulary mismatch without requiring an external vector API.
 */
export async function expandQueryWithGroq(rawQuery: string): Promise<string> {
  const clean = rawQuery.trim();
  if (clean.length < 10) return clean;

  const cacheKey = clean.toLowerCase().slice(0, 200);
  const cached = expandCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60_000) {
    return cached.expanded;
  }

  const fastModel = modelFor("fast");
  try {
    const out = await runWithGroqPool(
      { model: fastModel, fallbackModels: ["openai/gpt-oss-20b"] },
      async (cfg) => {
        const client = new ChatOpenAI({
          model: cfg.model,
          temperature: 0,
          maxTokens: 140,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
          ...(cfg.baseURL.includes("api.groq.com") ? { modelKwargs: { response_format: { type: "json_object" } } } : {}),
          timeout: 8_000,
          maxRetries: 0,
        });
        const res = await client.invoke([
          [
            "system",
            'Extract up to 6 concise cybersecurity/GTM synonyms, acronyms, or related concepts + key company/product entities for search recall. Output JSON ONLY: {"synonyms":["..."],"entities":["..."]}. Never answer the question.',
          ],
          ["human", clean.slice(0, 420)],
        ]);
        const txt = typeof res.content === "string"
          ? res.content
          : Array.isArray(res.content)
            ? res.content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
            : String(res.content ?? "");
        return QueryExpandSchema.parse(parseGroqJsonObjectPayload(txt));
      },
    );
    const extras = [...out.entities, ...out.synonyms]
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !clean.toLowerCase().includes(s.toLowerCase()));
    const combined = extras.length > 0 ? `${clean} ${extras.join(" ")}` : clean;
    if (expandCache.size > 200) expandCache.clear();
    expandCache.set(cacheKey, { at: Date.now(), expanded: combined });
    return combined;
  } catch {
    return clean;
  }
}

/** Node-side lexical BM25 + rare-entity + trust + diversity reranker across candidate hits. */
export function rerankKnowledgeHits(
  rawQuery: string,
  hits: UnifiedKnowledgeHit[],
  expandedQuery = "",
  maxOut = 12,
  entityNeedles: string[] = [],
): UnifiedKnowledgeHit[] {
  if (hits.length <= 1) return hits.slice(0, maxOut);

  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

  const queryTerms = [...new Set(tokenize(rawQuery))];
  const entityTerms = [
    ...new Set(
      (entityNeedles.length > 0 ? entityNeedles : queryTerms.filter((t) => !GENERIC_QUERY_WORDS.has(t)))
        .map((t) => t.toLowerCase()),
    ),
  ];
  const expandedTerms = [...new Set(tokenize(expandedQuery).filter((t) => !queryTerms.includes(t)))];
  const phraseNeedle = rawQuery.trim().toLowerCase().slice(0, 48);

  const scored = hits.map((hit) => {
    const titleLow = hit.title.toLowerCase();
    const bodyLow = `${hit.title} ${hit.sourceLabel} ${hit.snippet}`.toLowerCase();
    let boost = hit.score;

    let qHits = 0;
    for (const term of queryTerms) {
      if (titleLow.includes(term)) boost += 0.45;
      if (bodyLow.includes(term)) qHits += 1;
    }
    for (const ent of entityTerms) {
      if (titleLow.includes(ent)) boost += 3.2;
      else if (bodyLow.includes(ent)) boost += 2.0;
    }
    if (queryTerms.length > 0) {
      boost += (qHits / queryTerms.length) * 0.9;
    }
    for (const syn of expandedTerms) {
      if (bodyLow.includes(syn)) boost += 0.14;
    }
    if (phraseNeedle.length >= 5 && bodyLow.includes(phraseNeedle)) {
      boost += 0.75;
    }
    if (hit.trustTier === "verified_internal") boost += 0.25;
    if (hit.sourceLabel.includes("Saved")) boost += 0.2;

    const tokenSet = new Set(tokenize(`${hit.title} ${hit.snippet.slice(0, 220)}`));
    return { hit, boost, tokenSet };
  });

  scored.sort((a, b) => b.boost - a.boost);

  const selected: UnifiedKnowledgeHit[] = [];
  const chosenSets: Array<Set<string>> = [];
  for (const item of scored) {
    if (selected.length >= maxOut) break;
    let isDuplicate = false;
    for (const prev of chosenSets) {
      let overlap = 0;
      for (const tok of item.tokenSet) {
        if (prev.has(tok)) overlap += 1;
      }
      const denom = Math.max(1, Math.min(item.tokenSet.size, prev.size));
      if (overlap / denom >= 0.72) {
        isDuplicate = true;
        break;
      }
    }
    if (!isDuplicate) {
      selected.push({ ...item.hit, score: Number(item.boost.toFixed(3)) });
      chosenSets.push(item.tokenSet);
    }
  }
  return selected;
}

/**
 * Single-connection atomic federated retrieval across all MeshDefend knowledge domains.
 * Combines PostgreSQL FTS across expanded terms, pg_trgm/ILIKE fuzzy recall, team visibility,
 * 180d cyber incident dossiers, and saved bookmark notes without exhausting PgPool limits.
 */
export async function queryUnifiedKnowledge(
  pool: Pool | undefined,
  ownerOid: string,
  rawQuery: string,
  options?: {
    scopes?: string[];
    limit?: number;
    maxSnippetChars?: number;
    expandedQuery?: string;
    incidentDays?: number;
    blogDays?: number;
    savedOnly?: boolean;
    entityNeedles?: string[];
    countryCodes?: string[];
    severityFocus?: "critical" | "high" | null;
  },
): Promise<UnifiedKnowledgeHit[]> {
  if (!pool) return [];
  const scopes = normalizeScopes(options?.scopes);
  const limit = Math.min(36, Math.max(4, options?.limit ?? 16));
  const snippetCap = Math.min(900, Math.max(200, options?.maxSnippetChars ?? 480));
  const query = rawQuery.trim();
  const effectiveQuery = (options?.expandedQuery ?? query).trim();
  const hasCoreTerms = query.replace(/[^\p{L}\p{N}]+/gu, " ").trim().length >= 3;
  const hasExpTerms = effectiveQuery.replace(/[^\p{L}\p{N}]+/gu, " ").trim().length >= 3;
  const incidentDays = Math.min(365, Math.max(1, options?.incidentDays ?? 180));
  const blogDays = Math.min(365, Math.max(1, options?.blogDays ?? 120));
  const savedOnly = Boolean(options?.savedOnly);

  const entityNeedles = (options?.entityNeedles ?? []).filter((s) => s.trim().length >= 3);
  const entityPatterns = entityNeedles.map((s) => `%${s.trim()}%`);
  const countryCodes = (options?.countryCodes ?? []).map((c) => c.toUpperCase());
  const severityFocus = options?.severityFocus ?? null;

  const metaStopwordRegex =
    "\\m(summarize|summarise|summary|overview|themes?|topics?|trends?|biggest|major|top|key|recent|latest|monitored|monitor|monitoring|tracked|track|competitors?|blogs?|articles?|posts?|linkedin|signals?|compare|comparison|versus|vs|across|between|our|their|what|show|tell|give|list|analyze|analyse|current|active|talk|does|mention|say|says|discuss|everything|happening)\\M";
  const cleanedCoreSql = `trim(regexp_replace(regexp_replace($1::text, '${metaStopwordRegex}', ' ', 'gi'), '\\s+', ' ', 'g'))`;
  const cleanedExpSql = `trim(regexp_replace(regexp_replace($6::text, '${metaStopwordRegex}', ' ', 'gi'), '\\s+', ' ', 'g'))`;
  const coreTsClause = hasCoreTerms
    ? `NULLIF(${textSearchQuery(cleanedCoreSql)}, ''::tsquery)`
    : "NULL::tsquery";
  const expTsClause = hasExpTerms
    ? `NULLIF(${textSearchQuery(cleanedExpSql)}, ''::tsquery)`
    : "NULL::tsquery";

  const sql = `
    WITH q AS (
      SELECT
        $1::text AS raw_text,
        $6::text AS expanded_text,
        $2::text AS owner_oid,
        $3::text[] AS scopes,
        $4::integer AS snippet_cap,
        ${coreTsClause} AS fts_core,
        ${expTsClause} AS fts_or,
        left(trim($1::text), 80) AS fuzzy_needle,
        $7::integer AS incident_days,
        $8::integer AS blog_days,
        $9::boolean AS saved_only,
        $10::text[] AS entity_patterns,
        $11::text[] AS country_codes,
        $12::text AS severity_focus,
        ($1::text ~* '(blog|blogs|article|articles|competitor|competitors|commvault|rubrik|dell|veeam|cohesity|rss|crawled)') AS focus_blogs,
        ($1::text ~* '(linkedin|signal|signals|social|watchlist|corpus|people|executive|exec|feed)') AS focus_linkedin,
        ($1::text ~* '(breach|breached|ransomware|incident|incidents|victim|cve|exploit|malware|resoc|outreach|claim|attack|attacked)') AS focus_incidents,
        ($1::text ~* '(rfp|rfps|rfi|tender|tenders|procurement|bid|bids|solicitation|rup|sirup|gem|inaproc|sam\.gov|deadline)') AS focus_rfps,
        ($1::text ~* '(hiring|hire|job|jobs|opening|openings|recruit|career|ciso|cro|resilience|continuity|naukri|indeed|glassdoor|greenhouse|lever|ashby)') AS focus_hiring,
        ($1::text ~* '(meshdefend|founder|internal|knowledge|rule|framework|draft|newsletter|created)') AS focus_internal,
        ($1::text ~* '(summar|overview|theme|trend|topic|biggest|major|compare|comparison|\\yvs\\y|versus|across|what are)') AS is_overview
    ),
    combined AS (
      -- 1. Verified Internal Truth (Tejas knowledge base + shared workspace KB docs + memory)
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
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', COALESCE(tk.metadata->>'doc_title', '') || ' ' || tk.content) @@ q.fts_or
            THEN ts_rank_cd(to_tsvector('english', COALESCE(tk.metadata->>'doc_title', '') || ' ' || tk.content), q.fts_or) * 2.2 + 0.35
            ELSE 0.08 END
          + CASE WHEN length(q.fuzzy_needle) >= 3 AND tk.content ILIKE ('%' || q.fuzzy_needle || '%') THEN 0.55 ELSE 0.0 END
          + CASE WHEN tk.claim_type IN ('approved_claim', 'positioning') THEN 0.35 ELSE 0.0 END
        )::double precision AS score,
        false AS is_saved_item
      FROM tejas_knowledge_base tk, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND NOT q.saved_only
        AND tk.claim_type <> 'voice_rule'
        AND (tk.metadata->>'owner_oid' IS NULL OR tk.metadata->>'owner_oid' IN ('workspace', 'local-preview', q.owner_oid))

      UNION ALL

      -- 1b. Dynamic Custom Workspace Knowledge Docs (always_core / rag_search; battlecards stay external_blog)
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
            THEN ts_rank_cd(to_tsvector('english', coalesce(kd.title,'') || ' ' || coalesce(kd.content_markdown,'')), q.fts_or) * 2.5 + 0.4
            ELSE 0.22 END
          + CASE WHEN length(q.fuzzy_needle) >= 3 AND (kd.title ILIKE ('%' || q.fuzzy_needle || '%') OR kd.content_markdown ILIKE ('%' || q.fuzzy_needle || '%')) THEN 0.6 ELSE 0.0 END
          + CASE WHEN kd.inject_mode = 'always_core' THEN 0.25 ELSE 0.0 END
        )::double precision AS score,
        false AS is_saved_item
      FROM workspace_knowledge_docs kd, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND NOT q.saved_only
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
            THEN ts_rank_cd(to_tsvector('english', lm.content), q.fts_or) * 2.4 + 0.35
            ELSE 0.25 END
        )::double precision AS score,
        false AS is_saved_item
      FROM linkedin_skill_memory lm, q
      WHERE 'founder_truth' = ANY(q.scopes)
        AND NOT q.saved_only
        AND lm.owner_oid IN ('workspace', 'local-preview', q.owner_oid)
        AND lm.content ~* '(^|\\n)\\s*-?\\s*filled:\\s*yes\\b'

      UNION ALL

      -- 2. Team-Shared & Personal Created Blogs, Newsletters & LinkedIn Drafts
      SELECT
        'created_blogs'::text AS entity_type,
        bd.id AS entity_id,
        'author_work'::text AS trust_tier,
        bd.title AS title,
        ('Created Blog Draft v' || bd.version::text)::text AS source_label,
        ('/blog-intelligence/create-blog?draft=' || bd.id)::text AS url,
        left(COALESCE(NULLIF(bd.markdown_content, ''), bd.user_prompt), q.snippet_cap) AS snippet,
        bd.updated_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(bd.title,'') || ' ' || coalesce(bd.markdown_content,'')) @@ q.fts_or
            THEN ts_rank_cd(to_tsvector('english', coalesce(bd.title,'') || ' ' || coalesce(bd.markdown_content,'')), q.fts_or) * 2.1 + 0.3
            ELSE 0.18 END
        )::double precision AS score,
        false AS is_saved_item
      FROM blog_drafts bd, q
      WHERE 'created_blogs' = ANY(q.scopes)
        AND NOT q.saved_only
        AND (bd.author_oid = q.owner_oid OR COALESCE(bd.visibility, 'team') = 'team')

      UNION ALL

      SELECT
        'newsletters'::text AS entity_type,
        bn.id AS entity_id,
        'author_work'::text AS trust_tier,
        ('#' || bn.issue_number::text || ' ' || bn.subject_line)::text AS title,
        'Created Newsletter Edition'::text AS source_label,
        ('/blog-intelligence/create-newsletter?edition=' || bn.id)::text AS url,
        left(COALESCE(NULLIF(bn.full_markdown, ''), bn.preview_text), q.snippet_cap) AS snippet,
        bn.created_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND to_tsvector('english', coalesce(bn.subject_line,'') || ' ' || coalesce(bn.full_markdown,'')) @@ q.fts_or
            THEN ts_rank_cd(to_tsvector('english', coalesce(bn.subject_line,'') || ' ' || coalesce(bn.full_markdown,'')), q.fts_or) * 1.9 + 0.3
            ELSE 0.14 END
        )::double precision AS score,
        false AS is_saved_item
      FROM blog_newsletters bn, q
      WHERE 'newsletters' = ANY(q.scopes)
        AND NOT q.saved_only
        AND (bn.author_oid = q.owner_oid OR COALESCE(bn.visibility, 'team') = 'team')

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
            THEN ts_rank_cd(to_tsvector('english', coalesce(gd.edited_text, gd.draft_text)), q.fts_or) * 1.8 + 0.25
            ELSE 0.12 END
          + CASE WHEN gd.status = 'approved' THEN 0.25 ELSE 0.0 END
        )::double precision AS score,
        false AS is_saved_item
      FROM generated_drafts gd, q
      WHERE 'linkedin_drafts' = ANY(q.scopes)
        AND NOT q.saved_only
        AND (gd.owner_oid = q.owner_oid OR COALESCE(gd.visibility, 'team') = 'team')

      UNION ALL

      -- 3. Crawled Competitor & Industry Blogs (all recent crawled articles + team/personal saved notes)
      SELECT
        'blogs'::text AS entity_type,
        ba.id AS entity_id,
        'external_blog'::text AS trust_tier,
        ba.title AS title,
        (ba.domain || CASE WHEN (ba.is_saved OR sba.article_id IS NOT NULL) THEN ' · Saved' ELSE '' END)::text AS source_label,
        ba.canonical_url AS url,
        left(
          CASE WHEN COALESCE(NULLIF(sba.notes, ''), NULLIF(ba.saved_notes, ''), '') <> ''
               THEN ('[Team Notes: ' || left(COALESCE(NULLIF(sba.notes, ''), ba.saved_notes), 140) || '] ' || COALESCE(NULLIF(ba.summary, ''), NULLIF(ba.content_markdown, ''), ba.title))
               ELSE COALESCE(NULLIF(ba.summary, ''), NULLIF(ba.content_markdown, ''), ba.title) END,
          q.snippet_cap
        ) AS snippet,
        ba.published_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND (
              ba.tsv @@ q.fts_or
              OR to_tsvector('english', left(COALESCE(ba.content_markdown, ''), 2400)) @@ q.fts_or
            )
            THEN greatest(
              ts_rank_cd(ba.tsv, q.fts_or) * 1.8,
              ts_rank_cd(to_tsvector('english', left(COALESCE(ba.content_markdown, ''), 2400)), q.fts_or) * 1.4
            ) + 1.0
            ELSE 0.06 END
          + CASE WHEN length(q.fuzzy_needle) >= 3 AND ba.title ILIKE ('%' || q.fuzzy_needle || '%') THEN 0.5 ELSE 0.0 END
          + CASE WHEN (ba.is_saved OR sba.article_id IS NOT NULL) THEN 0.35 ELSE 0.0 END
          + CASE WHEN ba.published_at >= NOW() - INTERVAL '14 days' THEN 0.12 ELSE 0.0 END
        )::double precision AS score,
        (ba.is_saved OR sba.article_id IS NOT NULL) AS is_saved_item
      FROM blog_articles ba
      CROSS JOIN q
      LEFT JOIN LATERAL (
        SELECT s.article_id, s.notes
          FROM saved_blog_articles s
         WHERE s.article_id = ba.id
           AND (s.owner_oid = q.owner_oid OR s.visibility = 'team')
         ORDER BY (s.owner_oid = q.owner_oid) DESC, s.saved_at DESC
         LIMIT 1
      ) sba ON TRUE
      WHERE 'blogs' = ANY(q.scopes)
        AND (
          ba.published_at >= NOW() - make_interval(days => q.blog_days)
          OR ba.is_saved = true
          OR sba.article_id IS NOT NULL
        )
        AND (NOT q.saved_only OR ba.is_saved = true OR sba.article_id IS NOT NULL)

      UNION ALL

      -- 4. LinkedIn Watchlist & Saved Feed Posts (soft-deleted Recycle Bin posts strictly excluded)
      SELECT
        'linkedin'::text AS entity_type,
        sp.post_id AS entity_id,
        'external_social'::text AS trust_tier,
        left(regexp_replace(sp.post_text, E'[\\r\\n]+', ' ', 'g'), 95)::text AS title,
        (
          sp.author
          || ' (LinkedIn · ' || COALESCE(NULLIF(sp.keyword, ''), 'Watchlist')
          || CASE WHEN slsp.post_id IS NOT NULL THEN ' · Saved' ELSE '' END
          || ')'
        )::text AS source_label,
        sp.post_url AS url,
        left(
          CASE WHEN COALESCE(slsp.notes, '') <> '' THEN ('[Notes: ' || left(slsp.notes, 120) || '] ' || sp.post_text)
               ELSE sp.post_text END,
          q.snippet_cap
        ) AS snippet,
        sp.published_at AS published_at,
        (
          CASE WHEN q.fts_or IS NOT NULL AND sp.search_document @@ q.fts_or
            THEN ts_rank_cd(sp.search_document, q.fts_or) * 1.6 + 1.0
            WHEN q.fts_or IS NOT NULL AND to_tsvector('english', left(sp.post_text, 1500)) @@ q.fts_or
            THEN ts_rank_cd(to_tsvector('english', left(sp.post_text, 1500)), q.fts_or) * 1.2 + 1.0
            ELSE 0.055 END
          + CASE WHEN slsp.post_id IS NOT NULL THEN 0.30 ELSE 0.0 END
        )::double precision AS score,
        (slsp.post_id IS NOT NULL) AS is_saved_item
      FROM social_linkedin_posts sp
      CROSS JOIN q
      LEFT JOIN LATERAL (
        SELECT s.post_id, s.note AS notes
          FROM social_linkedin_saved_posts s
         WHERE s.post_id = sp.post_id
           AND (s.owner_oid = q.owner_oid OR s.visibility = 'team')
         ORDER BY (s.owner_oid = q.owner_oid) DESC, s.saved_at DESC
         LIMIT 1
      ) slsp ON TRUE
      WHERE 'linkedin' = ANY(q.scopes)
        AND sp.deleted_at IS NULL
        AND (NOT q.saved_only OR slsp.post_id IS NOT NULL)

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
            THEN ts_rank_cd(to_tsvector('english', left(COALESCE(lpc.raw_text, ''), 1500)), q.fts_or) * 1.5 + 1.0
            ELSE 0.05
          END
          + CASE WHEN lpc.is_founder THEN 0.04 ELSE 0.0 END
        )::double precision AS score,
        false AS is_saved_item
      FROM linkedin_posts_corpus lpc, q
      WHERE 'linkedin' = ANY(q.scopes)
        AND NOT q.saved_only
        AND lpc.is_relevant = TRUE
        AND lpc.posted_at >= NOW() - make_interval(days => greatest(95, q.blog_days))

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
            THEN ts_rank_cd(to_tsvector('english', pt.text || ' ' || pt.author_name), q.fts_or) * 1.6 + 0.35
            ELSE 0.07 END
        )::double precision AS score,
        false AS is_saved_item
      FROM people_tracker_posts pt
      JOIN people_tracker_targets tgt USING (profile_url)
      CROSS JOIN q
      WHERE 'people' = ANY(q.scopes)
        AND NOT q.saved_only
        AND tgt.active = true

      UNION ALL

      -- 6. Clustered Cyber Incidents + 19-Column ResOC Dossier + Active 14d Outreach Claim
      SELECT
        'incidents'::text AS entity_type,
        ci.id AS entity_id,
        'external_social'::text AS trust_tier,
        (ci.victim || ': ' || ci.title)::text AS title,
        (
          'Cyber Incident (' || upper(ci.severity) || ' · ' || ci.attack_type || ' · ' || ci.country
          || CASE WHEN sci.incident_id IS NOT NULL THEN ' · Saved' ELSE '' END
          || CASE WHEN aol.normalized_company IS NOT NULL THEN ' · Claimed (' || aol.claim_status || ')' ELSE '' END
          || ')'
        )::text AS source_label,
        '/cyber-incidents'::text AS url,
        left(
          COALESCE(NULLIF(ci.verified_attack_facts, ''), ci.summary)
          || CASE WHEN ci.resoc_operational_fit <> '' THEN (' | ResOC Fit: ' || left(ci.resoc_operational_fit, 130)) ELSE '' END
          || CASE WHEN ci.buyer_role_suggested <> '' THEN (' | Target Buyer: ' || ci.buyer_role_suggested) ELSE '' END
          || CASE WHEN COALESCE(sci.notes, '') <> '' THEN (' | Notes: ' || left(sci.notes, 90)) ELSE '' END
          || ' [' || ci.kind || ', ' || ci.sector || ', ' || ci.next_action || ', ' || ci.outreach_sensitivity
          || ', ' || ci.source_count::text || ' src, ' || to_char(ci.reported_date, 'YYYY-MM-DD') || ']',
          q.snippet_cap
        ) AS snippet,
        COALESCE(ci.last_seen_at, ci.first_seen_at) AS published_at,
        (
          CASE WHEN q.fts_core IS NOT NULL AND (
              ci.tsv @@ q.fts_core
              OR to_tsvector('english',
                coalesce(ci.victim, '') || ' ' || coalesce(ci.title, '') || ' ' || coalesce(ci.attack_type, '') || ' ' ||
                coalesce(ci.summary, '') || ' ' || coalesce(ci.verified_attack_facts, '') || ' ' ||
                coalesce(ci.resoc_operational_fit, '') || ' ' || coalesce(ci.buyer_role_suggested, '') || ' ' || coalesce(ci.updates_detail, '')
              ) @@ q.fts_core
            )
            THEN greatest(
              ts_rank_cd(ci.tsv, q.fts_core),
              ts_rank_cd(to_tsvector('english', coalesce(ci.victim,'') || ' ' || coalesce(ci.verified_attack_facts,'') || ' ' || coalesce(ci.resoc_operational_fit,'')), q.fts_core)
            ) * 2.4 + 1.15
            WHEN q.fts_or IS NOT NULL AND ci.tsv @@ q.fts_or
            THEN ts_rank_cd(ci.tsv, q.fts_or) * 0.8 + 0.55
            ELSE 0.065 END
          + CASE WHEN cardinality(q.entity_patterns) > 0 AND EXISTS (
              SELECT 1 FROM unnest(q.entity_patterns) ep
               WHERE ci.victim ILIKE ep OR ci.title ILIKE ep
            ) THEN 4.5
            WHEN cardinality(q.entity_patterns) > 0 AND EXISTS (
              SELECT 1 FROM unnest(q.entity_patterns) ep
               WHERE ci.summary ILIKE ep OR ci.verified_attack_facts ILIKE ep
            ) THEN 2.6
            ELSE 0.0 END
          + CASE WHEN cardinality(q.country_codes) > 0 AND upper(ci.country) = ANY(q.country_codes) THEN 3.2 ELSE 0.0 END
          + CASE ci.severity WHEN 'critical' THEN 0.55 WHEN 'high' THEN 0.25 ELSE 0.0 END
          + CASE WHEN sci.incident_id IS NOT NULL THEN 0.30 ELSE 0.0 END
          + least(0.20, ci.source_count * 0.04)
          + CASE WHEN ci.reported_date >= CURRENT_DATE - 3 THEN 0.90
                 WHEN ci.reported_date >= CURRENT_DATE - 7 THEN 0.55
                 WHEN ci.reported_date >= CURRENT_DATE - 14 THEN 0.25 ELSE 0.0 END
        )::double precision AS score,
        (sci.incident_id IS NOT NULL) AS is_saved_item
      FROM cyber_incidents ci
      CROSS JOIN q
      LEFT JOIN LATERAL (
        SELECT s.incident_id, s.notes
          FROM saved_cyber_incidents s
         WHERE s.incident_id = ci.id
           AND (s.owner_oid = q.owner_oid OR s.visibility = 'team')
         ORDER BY (s.owner_oid = q.owner_oid) DESC, s.saved_at DESC
         LIMIT 1
      ) sci ON TRUE
      LEFT JOIN account_outreach_locks aol
        ON aol.normalized_company = trim(regexp_replace(lower(ci.victim_normalized), '[^a-z0-9]+', ' ', 'g'))
       AND aol.claim_status NOT IN ('closed', 'won')
       AND aol.cooldown_until > NOW()
      WHERE 'incidents' = ANY(q.scopes)
        AND ci.triage_status <> 'dismissed'
        AND (
          ci.reported_date >= CURRENT_DATE - q.incident_days
          OR ci.first_seen_at >= NOW() - make_interval(days => q.incident_days)
          OR sci.incident_id IS NOT NULL
        )
        AND (
          q.severity_focus IS NULL
          OR ci.severity = q.severity_focus
          OR (q.severity_focus = 'high' AND ci.severity IN ('critical', 'high'))
        )
        AND (
          cardinality(q.country_codes) = 0
          OR upper(ci.country) = ANY(q.country_codes)
          OR (upper('IN') = ANY(q.country_codes) AND (ci.title ~* '\\yIndia\\y' OR ci.summary ~* '\\yIndia\\y' OR ci.verified_attack_facts ~* '\\yIndia\\y'))
          OR (upper('FR') = ANY(q.country_codes) AND (ci.title ~* '\\yFrance\\y' OR ci.summary ~* '\\yFrance\\y'))
          OR (upper('DE') = ANY(q.country_codes) AND (ci.title ~* '\\yGermany\\y' OR ci.summary ~* '\\yGermany\\y'))
        )
        AND (NOT q.saved_only OR sci.incident_id IS NOT NULL)

      UNION ALL

      -- 7. RFP / RFI Procurement Opportunities
      SELECT
        'rfps'::text AS entity_type,
        o.id::text AS entity_id,
        'external_social'::text AS trust_tier,
        (o.buyer_org || ': ' || o.opportunity_title)::text AS title,
        (
          'RFP (' || o.country || ' · ' || o.verification_tier || ' · ' || o.fit_route
          || CASE WHEN o.is_bookmarked THEN ' · Saved' ELSE '' END
          || ')'
        )::text AS source_label,
        ('/rfp-radar?id=' || o.id::text)::text AS url,
        left(
          COALESCE(NULLIF(o.requirements_verified, ''), o.opportunity_title)
          || CASE WHEN o.meshdefend_fit_analysis <> '' THEN (' | Fit (' || o.fit_score::text || '/100): ' || left(o.meshdefend_fit_analysis, 140)) ELSE '' END
          || CASE WHEN cardinality(o.tech_tags) > 0 THEN (' | Stack: ' || array_to_string(o.tech_tags, ', ')) ELSE '' END
          || ' [' || o.notice_stage || ', ' || o.portal_status || ', ID ' || o.stable_notice_id
          || CASE WHEN o.bid_deadline_display <> '' THEN ', Due ' || o.bid_deadline_display ELSE '' END
          || ']',
          q.snippet_cap
        ) AS snippet,
        COALESCE(o.last_checked_at, o.updated_at, o.first_seen_at) AS published_at,
        (
          CASE WHEN q.fts_core IS NOT NULL AND o.tsv @@ q.fts_core
            THEN ts_rank_cd(o.tsv, q.fts_core) * 2.4 + 1.25
            WHEN q.fts_or IS NOT NULL AND o.tsv @@ q.fts_or
            THEN ts_rank_cd(o.tsv, q.fts_or) * 0.9 + 0.65
            ELSE 0.065 END
          + CASE WHEN cardinality(q.entity_patterns) > 0 AND EXISTS (
              SELECT 1 FROM unnest(q.entity_patterns) ep
               WHERE o.buyer_org ILIKE ep OR o.opportunity_title ILIKE ep OR o.stable_notice_id ILIKE ep
            ) THEN 4.5 ELSE 0.0 END
          + CASE WHEN cardinality(q.country_codes) > 0 AND upper(o.country) = ANY(q.country_codes) THEN 3.0 ELSE 0.0 END
          + CASE WHEN o.verification_tier = 'PRIMARY_VERIFIED' THEN 0.45 WHEN o.verification_tier = 'BUYER_ATTRIBUTED' THEN 0.25 ELSE 0.0 END
          + (o.fit_score::double precision / 200.0)
          + CASE WHEN o.is_bookmarked THEN 0.35 ELSE 0.0 END
        )::double precision AS score,
        o.is_bookmarked AS is_saved_item
      FROM rfp_opportunities o
      CROSS JOIN q
      WHERE 'rfps' = ANY(q.scopes)
        AND o.archived_at IS NULL
        AND o.fit_route <> 'ARCHIVED_NO_FIT'
        AND (cardinality(q.country_codes) = 0 OR upper(o.country) = ANY(q.country_codes))
        AND (NOT q.saved_only OR o.is_bookmarked)

      UNION ALL

      -- 8. Cyber Resilience Multi-Platform Hiring Signals
      SELECT
        'hiring'::text AS entity_type,
        hs.id::text AS entity_id,
        'external_social'::text AS trust_tier,
        (hs.company_name || ': ' || hs.raw_title)::text AS title,
        (
          'Hiring (' || hs.country_code || ' · ' || array_to_string(hs.platforms_seen, ', ')
          || CASE WHEN hss.signal_id IS NOT NULL THEN ' · Saved' ELSE '' END
          || ')'
        )::text AS source_label,
        ('/hiring-radar?id=' || hs.id::text)::text AS url,
        left(
          'Matched: ' || hs.matched_role_title || ' (' || hs.seniority_tier || ')'
          || CASE WHEN hs.location_raw <> '' THEN (' · ' || hs.location_raw) ELSE '' END
          || CASE WHEN hs.salary_text <> '' THEN (' · ' || hs.salary_text) ELSE '' END
          || CASE WHEN hs.gtm_fit_angle <> '' THEN (' | ' || hs.gtm_fit_angle) ELSE '' END
          || CASE WHEN cardinality(hs.tech_stack_tags) > 0 THEN (' | Stack: ' || array_to_string(hs.tech_stack_tags, ', ')) ELSE '' END,
          q.snippet_cap
        ) AS snippet,
        COALESCE(hs.posted_at, hs.first_seen_at) AS published_at,
        (
          CASE WHEN q.fts_core IS NOT NULL AND hs.tsv @@ q.fts_core
            THEN ts_rank_cd(hs.tsv, q.fts_core) * 2.4 + 1.15
            WHEN q.fts_or IS NOT NULL AND hs.tsv @@ q.fts_or
            THEN ts_rank_cd(hs.tsv, q.fts_or) * 0.9 + 0.60
            ELSE 0.065 END
          + CASE WHEN cardinality(q.entity_patterns) > 0 AND EXISTS (
              SELECT 1 FROM unnest(q.entity_patterns) ep
               WHERE hs.company_name ILIKE ep OR hs.raw_title ILIKE ep OR hs.matched_role_title ILIKE ep
            ) THEN 4.2 ELSE 0.0 END
          + CASE WHEN cardinality(q.country_codes) > 0 AND upper(hs.country_code) = ANY(q.country_codes) THEN 3.0 ELSE 0.0 END
          + CASE WHEN hs.seniority_tier = 'c_suite' THEN 0.50 WHEN hs.seniority_tier = 'vp_head' THEN 0.30 ELSE 0.0 END
          + CASE WHEN hss.signal_id IS NOT NULL THEN 0.35 ELSE 0.0 END
        )::double precision AS score,
        (hss.signal_id IS NOT NULL) AS is_saved_item
      FROM hiring_signals hs
      CROSS JOIN q
      LEFT JOIN LATERAL (
        SELECT s.signal_id
          FROM hiring_saved_signals s
         WHERE s.signal_id = hs.id AND (s.owner_oid = q.owner_oid OR s.visibility = 'team')
         LIMIT 1
      ) hss ON TRUE
      WHERE 'hiring' = ANY(q.scopes)
        AND hs.deleted_at IS NULL
        AND hs.triage_status <> 'dismissed'
        AND (cardinality(q.country_codes) = 0 OR upper(hs.country_code) = ANY(q.country_codes))
        AND (NOT q.saved_only OR hss.signal_id IS NOT NULL)
    ),
    filtered AS (
      SELECT
        c.*,
        CASE
          WHEN c.entity_type = 'blogs' THEN split_part(c.source_label, ' ', 1)
          WHEN c.entity_type = 'incidents' THEN c.entity_id
          WHEN c.entity_type = 'rfps' THEN c.entity_id
          WHEN c.entity_type = 'hiring' THEN c.entity_id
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
        CASE entity_type WHEN 'founder_truth' THEN 0 WHEN 'incidents' THEN 1 WHEN 'blogs' THEN 2 WHEN 'people' THEN 3 WHEN 'linkedin' THEN 4 ELSE 5 END ASC,
        is_fts_hit DESC,
        score DESC,
        published_at DESC NULLS LAST
    ),
    source_ranked AS (
      SELECT
        d.*,
        ROW_NUMBER() OVER (
          PARTITION BY d.entity_type, d.source_bucket
          ORDER BY d.is_fts_hit DESC, d.is_saved_item DESC, d.score DESC, d.published_at DESC NULLS LAST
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
          WHEN q.fts_or IS NOT NULL AND NOT q.is_overview AND NOT q.focus_blogs AND NOT q.focus_linkedin AND NOT q.focus_incidents AND NOT q.focus_rfps AND NOT q.focus_hiring THEN
            CASE
              WHEN dr.is_fts_hit AND (
                (dr.entity_type = 'founder_truth' AND dr.domain_rank <= 8)
                OR (dr.entity_type IN ('created_blogs', 'newsletters') AND dr.domain_rank <= 4)
                OR (dr.entity_type IN ('blogs', 'linkedin', 'people', 'incidents', 'rfps', 'hiring') AND dr.domain_rank <= 5)
                OR (dr.entity_type = 'linkedin_drafts' AND dr.domain_rank <= 2)
              ) THEN 0
              WHEN dr.is_fts_hit THEN 1
              WHEN dr.domain_rank <= 2 THEN 2
              ELSE 3
            END
          WHEN q.focus_hiring AND NOT q.focus_rfps AND NOT q.focus_incidents AND NOT q.focus_blogs THEN
            CASE
              WHEN dr.entity_type = 'hiring' AND dr.domain_rank <= 10 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 3 THEN 1
              WHEN dr.entity_type IN ('incidents', 'linkedin', 'people') AND dr.domain_rank <= 2 THEN 1
              ELSE 3
            END
          WHEN q.focus_rfps AND NOT q.focus_incidents AND NOT q.focus_blogs THEN
            CASE
              WHEN dr.entity_type = 'rfps' AND dr.domain_rank <= 10 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 3 THEN 1
              WHEN dr.entity_type IN ('blogs', 'incidents') AND dr.domain_rank <= 2 THEN 1
              ELSE 3
            END
          WHEN q.focus_incidents AND NOT q.focus_blogs THEN
            CASE
              WHEN dr.entity_type = 'incidents' AND dr.domain_rank <= 10 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 3 THEN 1
              WHEN dr.entity_type IN ('blogs', 'linkedin', 'created_blogs', 'newsletters') AND dr.domain_rank <= 2 THEN 1
              ELSE 3
            END
          WHEN q.focus_blogs AND NOT q.focus_linkedin THEN
            CASE
              WHEN dr.entity_type = 'blogs' AND dr.domain_rank <= 10 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 2 THEN 1
              WHEN dr.entity_type IN ('linkedin', 'people', 'incidents', 'created_blogs', 'newsletters') AND dr.domain_rank <= 2 THEN 1
              ELSE 3
            END
          WHEN q.focus_linkedin AND NOT q.focus_blogs THEN
            CASE
              WHEN dr.entity_type = 'linkedin' AND dr.domain_rank <= 8 THEN 0
              WHEN dr.entity_type = 'people' AND dr.domain_rank <= 4 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= 2 THEN 1
              WHEN dr.entity_type IN ('blogs', 'incidents', 'linkedin_drafts', 'newsletters') AND dr.domain_rank <= 1 THEN 1
              ELSE 3
            END
          WHEN (q.focus_blogs AND q.focus_linkedin) OR q.is_overview THEN
            CASE
              WHEN dr.entity_type = 'blogs' AND dr.domain_rank <= 6 THEN 0
              WHEN dr.entity_type = 'linkedin' AND dr.domain_rank <= 5 THEN 0
              WHEN dr.entity_type = 'incidents' AND dr.domain_rank <= 5 THEN 0
              WHEN dr.entity_type = 'people' AND dr.domain_rank <= 3 THEN 0
              WHEN dr.entity_type = 'founder_truth' AND dr.domain_rank <= CASE WHEN q.focus_internal OR NOT (q.focus_blogs OR q.focus_linkedin) THEN 4 ELSE 2 END THEN 1
              WHEN dr.entity_type IN ('created_blogs', 'newsletters', 'linkedin_drafts') AND dr.domain_rank <= 1 THEN 1
              ELSE 3
            END
          ELSE
            CASE WHEN dr.domain_rank <= 3 THEN 0 ELSE 2 END
        END AS priority_tier,
        (q.is_overview OR q.focus_blogs OR q.focus_linkedin OR q.focus_incidents) AS prefer_interleave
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
  }>(sql, [
    query,
    ownerOid,
    scopes,
    snippetCap,
    limit,
    effectiveQuery,
    incidentDays,
    blogDays,
    savedOnly,
    entityPatterns,
    countryCodes,
    severityFocus,
  ]);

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

/**
 * Hydrates top 2–3 retrieved hits with full markdown, full 19-column ResOC dossiers,
 * source URLs, and 14-day outreach lock ownership for deep synthesis.
 */
export async function hydrateTopEntities(
  pool: Pool | undefined,
  ownerOid: string,
  hits: UnifiedKnowledgeHit[],
  maxEntities = 3,
): Promise<string[]> {
  if (!pool || hits.length === 0) return [];
  const candidates = hits
    .filter((h) => ["incidents", "rfps", "hiring", "blogs", "created_blogs", "founder_truth"].includes(h.entityType))
    .slice(0, maxEntities);
  const blocks: string[] = [];

  for (const hit of candidates) {
    try {
      if (hit.entityType === "hiring") {
        const res = await pool.query<{
          company_name: string;
          raw_title: string;
          matched_role_title: string;
          seniority_tier: string;
          role_family: string;
          country_code: string;
          location_raw: string;
          work_mode: string;
          salary_text: string;
          platforms_seen: string[];
          gtm_fit_angle: string;
          tech_stack_tags: string[];
          canonical_url: string;
          direct_apply_url: string;
          body_text: string;
        }>(
          `SELECT company_name, raw_title, matched_role_title, seniority_tier, role_family, country_code,
                  location_raw, work_mode, salary_text, platforms_seen, gtm_fit_angle, tech_stack_tags,
                  canonical_url, direct_apply_url, left(body_text, 900) AS body_text
             FROM hiring_signals
            WHERE id = $1::uuid AND deleted_at IS NULL
            LIMIT 1`,
          [hit.entityId],
        );
        const row = res.rows[0];
        if (!row) continue;
        blocks.push(
          [
            `[HIRING SIGNAL DOSSIER | id=${hit.entityId} | ${row.company_name} (${row.country_code})]`,
            `Role: ${row.raw_title} (Matched: ${row.matched_role_title} · ${row.seniority_tier} · ${row.role_family})`,
            `Platforms: ${row.platforms_seen.join(", ")} | Work Mode: ${row.work_mode} | Location: ${row.location_raw || row.country_code}`,
            row.salary_text ? `Compensation: ${row.salary_text}` : "",
            row.gtm_fit_angle ? `MeshDefend Fit Angle: ${row.gtm_fit_angle}` : "",
            row.tech_stack_tags.length ? `Tech/Compliance Stack: ${row.tech_stack_tags.join(", ")}` : "",
            row.body_text ? `Excerpt: ${row.body_text}` : "",
            `Source URL: ${row.direct_apply_url || row.canonical_url}`,
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } else if (hit.entityType === "rfps") {
        const res = await pool.query<{
          buyer_org: string;
          country: string;
          opportunity_title: string;
          stable_notice_id: string;
          notice_stage: string;
          portal_status: string;
          verification_tier: string;
          bid_deadline_display: string;
          bid_deadline_tz: string;
          budget_emd_text: string;
          budget_verified: boolean;
          requirements_verified: string;
          stated_tech_incumbent: string;
          incumbent_name: string;
          meshdefend_fit_analysis: string;
          fit_route: string;
          fit_score: number;
          technical_eligibility_risks: string;
          outreach_rationale: string;
          procurement_route: string;
          official_source_url: string;
          aggregator_url: string;
          contacts_display: string;
        }>(
          `SELECT buyer_org, country, opportunity_title, stable_notice_id, notice_stage, portal_status,
                  verification_tier, bid_deadline_display, bid_deadline_tz, budget_emd_text, budget_verified,
                  requirements_verified, stated_tech_incumbent, incumbent_name, meshdefend_fit_analysis,
                  fit_route, fit_score, technical_eligibility_risks, outreach_rationale, procurement_route,
                  official_source_url, aggregator_url, contacts_display
             FROM rfp_opportunities
            WHERE id = $1::uuid
            LIMIT 1`,
          [hit.entityId],
        );
        const row = res.rows[0];
        if (!row) continue;
        blocks.push(
          [
            `[FULL RFP OPPORTUNITY DOSSIER | id=${hit.entityId} | ${row.buyer_org} (${row.country}) — ${row.stable_notice_id}]`,
            `Title: ${row.opportunity_title}`,
            `Verification & Status: ${row.verification_tier} · ${row.notice_stage} · Portal=${row.portal_status} | Deadline=${row.bid_deadline_display || "Open"} (${row.bid_deadline_tz})`,
            `Budget / EMD: ${row.budget_emd_text || "Not disclosed"} (Primary Verified: ${row.budget_verified ? "Yes" : "No"})`,
            `Fit & Route: ${row.fit_route} (${row.fit_score}/100) — ${row.meshdefend_fit_analysis.slice(0, 360)}`,
            row.requirements_verified ? `Verified Requirements: ${row.requirements_verified.slice(0, 600)}` : "",
            row.stated_tech_incumbent ? `Tech Stack / Incumbent: ${row.stated_tech_incumbent} (Incumbent: ${row.incumbent_name || "None noted"})` : "",
            row.technical_eligibility_risks ? `Eligibility Risks: ${row.technical_eligibility_risks.slice(0, 260)}` : "",
            row.contacts_display ? `Contacts (Compliance-Filtered): ${row.contacts_display.slice(0, 240)}` : "",
            `Procurement Route & Compliant Guidance: ${row.procurement_route || "Official portal"} | ${row.outreach_rationale.slice(0, 220)}`,
            row.official_source_url || row.aggregator_url ? `Sources: ${[row.official_source_url, row.aggregator_url].filter(Boolean).join(" | ")}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } else if (hit.entityType === "incidents") {
        const res = await pool.query<{
          victim: string;
          victim_normalized: string;
          title: string;
          severity: string;
          attack_type: string;
          country: string;
          sector: string;
          reported_date: string;
          verified_attack_facts: string;
          updates_detail: string;
          disruption_downtime: string;
          recovery_status: string;
          not_confirmed: string;
          resoc_operational_fit: string;
          buyer_role_suggested: string;
          people_to_contact: string;
          outreach_sensitivity: string;
          outreach_sensitivity_reason: string;
          next_action: string;
          official_source_url: string | null;
          summary: string;
        }>(
          `SELECT victim, victim_normalized, title, severity, attack_type, country, sector,
                  to_char(reported_date, 'YYYY-MM-DD') AS reported_date,
                  verified_attack_facts, updates_detail, disruption_downtime, recovery_status,
                  not_confirmed, resoc_operational_fit, buyer_role_suggested, people_to_contact,
                  outreach_sensitivity, outreach_sensitivity_reason, next_action, official_source_url, summary
             FROM cyber_incidents
            WHERE id = $1
            LIMIT 1`,
          [hit.entityId],
        );
        const row = res.rows[0];
        if (!row) continue;
        const companyKey = normalizeCompanyKey(row.victim || row.victim_normalized);
        const lockRes = companyKey
          ? await pool.query<{
              claimed_by_name: string;
              claim_status: string;
              cooldown_until: string;
            }>(
              `SELECT COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                      l.claim_status, to_char(l.cooldown_until, 'YYYY-MM-DD') AS cooldown_until
                 FROM account_outreach_locks l
                 LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
                WHERE l.normalized_company = $1
                  AND l.claim_status NOT IN ('closed', 'won')
                  AND l.cooldown_until > NOW()
                LIMIT 1`,
              [companyKey],
            )
          : { rows: [] };
        const lockText = lockRes.rows[0]
          ? `ACTIVE LOCK: Claimed by ${lockRes.rows[0].claimed_by_name} (${lockRes.rows[0].claim_status}) until ${lockRes.rows[0].cooldown_until}`
          : "Outreach Lock: Unclaimed";
        const srcRes = await pool.query<{ source_name: string; canonical_url: string }>(
          `SELECT source_name, canonical_url FROM cyber_incident_sources WHERE incident_id = $1 ORDER BY published_at_utc DESC LIMIT 3`,
          [hit.entityId],
        );
        const srcLinks = srcRes.rows.map((s) => `${s.source_name}: ${s.canonical_url}`).join(" | ");

        blocks.push(
          [
            `[DEEP INCIDENT DOSSIER | id=${hit.entityId} | ${row.victim} — ${row.severity.toUpperCase()} ${row.attack_type} | ${row.country} · ${row.sector} | ${row.reported_date}]`,
            `Action Guidance: ${row.next_action} | Sensitivity: ${row.outreach_sensitivity} (${row.outreach_sensitivity_reason || "Standard"}) | ${lockText}`,
            `Facts: ${(row.verified_attack_facts || row.summary).slice(0, 700)}`,
            row.disruption_downtime ? `Disruption: ${row.disruption_downtime.slice(0, 220)}` : "",
            row.recovery_status ? `Recovery: ${row.recovery_status.slice(0, 220)}` : "",
            row.resoc_operational_fit ? `ResOC Operational Fit: ${row.resoc_operational_fit.slice(0, 320)}` : "",
            row.buyer_role_suggested || row.people_to_contact
              ? `Buyers / Contacts: ${[row.buyer_role_suggested, row.people_to_contact].filter(Boolean).join(" — ").slice(0, 200)}`
              : "",
            row.not_confirmed ? `Not Confirmed: ${row.not_confirmed.slice(0, 180)}` : "",
            row.official_source_url || srcLinks ? `Sources: ${[row.official_source_url, srcLinks].filter(Boolean).join(" | ").slice(0, 260)}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        );
      } else if (hit.entityType === "blogs") {
        const res = await pool.query<{ title: string; domain: string; canonical_url: string; content_markdown: string; summary: string | null }>(
          `SELECT title, domain, canonical_url, left(content_markdown, 1800) AS content_markdown, summary
             FROM blog_articles
            WHERE id = $1
            LIMIT 1`,
          [hit.entityId],
        );
        const row = res.rows[0];
        if (row?.content_markdown) {
          blocks.push(
            `[FULL BLOG EXCERPT | id=${hit.entityId} | ${row.domain} | ${row.canonical_url}]\nTitle: ${row.title}\n${row.content_markdown}`,
          );
        }
      } else if (hit.entityType === "created_blogs") {
        const res = await pool.query<{ title: string; markdown_content: string }>(
          `SELECT title, left(markdown_content, 1600) AS markdown_content
             FROM blog_drafts
            WHERE id = $1 AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')
            LIMIT 1`,
          [hit.entityId, ownerOid],
        );
        const row = res.rows[0];
        if (row?.markdown_content) {
          blocks.push(`[FULL CREATED BLOG DRAFT | id=${hit.entityId}]\nTitle: ${row.title}\n${row.markdown_content}`);
        }
      } else if (hit.entityType === "founder_truth" && hit.entityId.startsWith("wdoc:")) {
        const docId = hit.entityId.slice(5);
        const res = await pool.query<{ title: string; content_markdown: string }>(
          `SELECT title, left(content_markdown, 1800) AS content_markdown
             FROM workspace_knowledge_docs
            WHERE id = $1::uuid AND owner_oid IN ('workspace', 'local-preview', $2) AND is_active = true
            LIMIT 1`,
          [docId, ownerOid],
        );
        const row = res.rows[0];
        if (row?.content_markdown) {
          blocks.push(`[FULL INTERNAL DOC | id=${hit.entityId}]\nTitle: ${row.title}\n${row.content_markdown}`);
        }
      }
    } catch {
      // Skip non-UUID or unavailable entity IDs cleanly
    }
  }
  return blocks;
}

/** Compact live SQL workspace snapshot across Incidents, Blogs, LinkedIn Corpus, Outreach Locks & Campaigns. */
export async function buildLiveSignalSnapshot(pool: Pool | undefined): Promise<string> {
  if (!pool) return "";
  try {
    const res = await pool.query<{
      blog_domains: string | null;
      watchlist_keywords: string | null;
      corpus_clusters: string | null;
      corpus_total: number;
      corpus_founder: number;
      incidents_total: number;
      incidents_7d: number;
      incidents_critical_7d: number;
      top_victims_14d: string | null;
      active_locks: string | null;
      active_collections: string | null;
    }>(`
      SELECT
        (
          SELECT string_agg(domain || ' (' || cnt || ', latest ' || latest_date || ')', '; ')
          FROM (
            SELECT domain, COUNT(*)::int AS cnt, to_char(MAX(published_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS latest_date
              FROM blog_articles
             WHERE published_at >= NOW() - INTERVAL '95 days'
             GROUP BY domain ORDER BY cnt DESC LIMIT 6
          ) bd
        ) AS blog_domains,
        (
          SELECT string_agg(kw || ' (' || cnt || ')', ', ')
          FROM (
            SELECT COALESCE(NULLIF(keyword, ''), 'Watchlist') AS kw, COUNT(*)::int AS cnt
              FROM social_linkedin_posts WHERE deleted_at IS NULL
             GROUP BY 1 ORDER BY cnt DESC LIMIT 6
          ) wk
        ) AS watchlist_keywords,
        (
          SELECT string_agg(cluster || ' (' || cnt || ')', ', ')
          FROM (
            SELECT COALESCE(NULLIF(topic_cluster, ''), 'Uncategorized') AS cluster, COUNT(*)::int AS cnt
              FROM linkedin_posts_corpus WHERE is_relevant = TRUE
             GROUP BY 1 ORDER BY cnt DESC LIMIT 6
          ) cc
        ) AS corpus_clusters,
        (SELECT COUNT(*)::int FROM linkedin_posts_corpus WHERE is_relevant = TRUE) AS corpus_total,
        (SELECT COUNT(*)::int FROM linkedin_posts_corpus WHERE is_relevant = TRUE AND is_founder = TRUE) AS corpus_founder,
        (SELECT COUNT(*)::int FROM cyber_incidents WHERE triage_status <> 'dismissed') AS incidents_total,
        (SELECT COUNT(*)::int FROM cyber_incidents WHERE triage_status <> 'dismissed' AND reported_date >= CURRENT_DATE - 7) AS incidents_7d,
        (SELECT COUNT(*)::int FROM cyber_incidents WHERE triage_status <> 'dismissed' AND severity IN ('critical', 'high') AND reported_date >= CURRENT_DATE - 7) AS incidents_critical_7d,
        (
          SELECT string_agg(victim || ' [' || severity || '/' || attack_type || ']', ', ')
          FROM (
            SELECT victim, severity, attack_type
              FROM cyber_incidents
             WHERE triage_status <> 'dismissed' AND reported_date >= CURRENT_DATE - 14
             ORDER BY (severity = 'critical') DESC, reported_date DESC, source_count DESC
             LIMIT 6
          ) tv
        ) AS top_victims_14d,
        (
          SELECT string_agg(l.company_display || ' (' || l.claim_status || ' by ' || COALESCE(NULLIF(u.display_name, ''), u.email, 'member') || ')', '; ')
          FROM (
            SELECT company_display, claim_status, claimed_by_oid
              FROM account_outreach_locks
             WHERE claim_status NOT IN ('closed', 'won') AND cooldown_until > NOW()
             ORDER BY updated_at DESC LIMIT 6
          ) l
          LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
        ) AS active_locks,
        (
          SELECT string_agg(c.name || ' (' || COALESCE(cnt.c, 0)::text || ')', ', ')
          FROM team_collections c
          LEFT JOIN LATERAL (SELECT count(*)::int AS c FROM team_collection_items i WHERE i.collection_id = c.id) cnt ON TRUE
          WHERE c.visibility = 'team' AND c.status = 'active'
          LIMIT 6
        ) AS active_collections
    `);
    const row = res.rows[0];
    if (!row) return "";
    const parts: string[] = [];
    parts.push(`Cyber Incidents: ${row.incidents_total} indexed (${row.incidents_7d} in 7d, ${row.incidents_critical_7d} critical/high)`);
    if (row.top_victims_14d) parts.push(`Top Recent Victims (14d): ${row.top_victims_14d}`);
    if (row.blog_domains) parts.push(`Monitored Blog Domains (95d): ${row.blog_domains}`);
    if (row.watchlist_keywords) parts.push(`LinkedIn Watchlist Keywords: ${row.watchlist_keywords}`);
    if (row.corpus_clusters) parts.push(`LinkedIn Corpus (${row.corpus_total} posts, ${row.corpus_founder} founder): ${row.corpus_clusters}`);
    if (row.active_locks) parts.push(`Active 14d Outreach Locks: ${row.active_locks}`);
    if (row.active_collections) parts.push(`Active Team Campaigns: ${row.active_collections}`);
    return parts.join("\n");
  } catch {
    return "";
  }
}

export async function getWorkspaceTelemetry(
  pool: Pool | undefined,
  ownerOid: string,
): Promise<WorkspaceTelemetry> {
  const ragMode = isEmbeddingConfigured() ? "hybrid_vector_fts" : "groq_multi_query_fts";
  const activeModel = modelFor("draft");
  const ragSummary = ragMode === "hybrid_vector_fts"
    ? "Hybrid Vector + Multi-Query FTS"
    : "Groq Multi-Query FTS + pg_trgm + Dossier Hydration";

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
      cyberIncidents: 0,
      savedIncidents: 0,
      activeOutreachLocks: 0,
      teamCollections: 0,
      ragMode,
      ragSummary,
      activeModel,
    };
  }

  const sql = `
    SELECT
      (SELECT count(*)::int FROM blog_sources WHERE is_active = true) AS crawled_blog_sources,
      (SELECT count(*)::int FROM blog_articles WHERE published_at >= NOW() - INTERVAL '95 days') AS crawled_blog_articles,
      (SELECT count(distinct article_id)::int FROM saved_blog_articles WHERE owner_oid = $1 OR visibility = 'team') AS saved_blog_articles,
      (SELECT count(*)::int FROM blog_drafts WHERE author_oid = $1 OR COALESCE(visibility, 'team') = 'team') AS created_blog_drafts,
      (SELECT count(*)::int FROM blog_newsletters WHERE author_oid = $1 OR COALESCE(visibility, 'team') = 'team') AS created_newsletters,
      (SELECT count(*)::int FROM social_linkedin_posts WHERE deleted_at IS NULL) AS linkedin_feed_posts,
      (SELECT count(distinct post_id)::int FROM social_linkedin_saved_posts WHERE owner_oid = $1 OR visibility = 'team') AS linkedin_saved_posts,
      (SELECT count(*)::int FROM people_tracker_targets WHERE active = true) AS people_targets,
      (SELECT count(*)::int FROM people_tracker_posts) AS people_posts,
      (SELECT count(*)::int FROM tejas_knowledge_base WHERE metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' IN ('workspace', 'local-preview', $1)) AS founder_knowledge_chunks,
      (SELECT (
        (SELECT count(*) FROM workspace_knowledge_docs WHERE owner_oid IN ('workspace', 'local-preview', $1) AND is_active = true AND length(trim(content_markdown)) > 0)
        + (SELECT count(*) FROM linkedin_skill_memory WHERE owner_oid IN ('workspace', 'local-preview', $1) AND content ~* '(^|\\n)\\s*-?\\s*filled:\\s*yes\\b')
      )::int) AS filled_memory_docs,
      (SELECT count(*)::int FROM generated_drafts WHERE (owner_oid = $1 OR COALESCE(visibility, 'team') = 'team') AND status = 'approved') AS linkedin_drafts_approved,
      (SELECT status FROM people_tracker_runs ORDER BY created_at DESC LIMIT 1) AS latest_people_run_status,
      (SELECT to_char(MAX(last_synced_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM blog_sources) AS latest_blog_sync_at,
      (SELECT count(*)::int FROM cyber_incidents WHERE triage_status <> 'dismissed') AS cyber_incidents,
      (SELECT count(distinct incident_id)::int FROM saved_cyber_incidents WHERE owner_oid = $1 OR visibility = 'team') AS saved_incidents,
      (SELECT count(*)::int FROM rfp_opportunities WHERE archived_at IS NULL AND fit_route <> 'ARCHIVED_NO_FIT') AS rfp_opportunities,
      (SELECT count(*)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed') AS hiring_signals,
      (SELECT count(*)::int FROM account_outreach_locks WHERE claim_status NOT IN ('closed', 'won') AND cooldown_until > NOW()) AS active_outreach_locks,
      (SELECT count(*)::int FROM team_collections WHERE status = 'active' AND (visibility = 'team' OR owner_oid = $1)) AS team_collections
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
    cyberIncidents: Number(row.cyber_incidents ?? 0),
    savedIncidents: Number(row.saved_incidents ?? 0),
    rfpOpportunities: Number(row.rfp_opportunities ?? 0),
    hiringSignals: Number(row.hiring_signals ?? 0),
    activeOutreachLocks: Number(row.active_outreach_locks ?? 0),
    teamCollections: Number(row.team_collections ?? 0),
    ragMode,
    ragSummary,
    activeModel,
  };
}

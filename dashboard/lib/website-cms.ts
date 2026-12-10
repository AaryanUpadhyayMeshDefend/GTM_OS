import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { QueryResult, QueryResultRow } from "pg";
import { z } from "zod";
import { canUserDeleteCompany, canUserEditCompany } from "./company";
import { isLoopbackDevOrigin } from "./newsletter";
import type { CurrentUser } from "./types";
import {
  DEFAULT_SEED_BLOGS,
  DEFAULT_SEED_NEWSROOM,
  DEFAULT_SEED_PODCASTS,
  DEFAULT_WEBSITE_LAYOUT_CONFIG,
  deriveExcerptFromMarkdown,
  estimateReadTimeMinutes,
  extractChaptersFromDescription,
  extractFirstMarkdownImageUrl,
  mergeWebsiteLayoutConfig,
  parseYoutubeDurationIso,
  parseYoutubeVideoId,
  sanitizeWebsiteUrl,
  slugifyWebsiteValue,
  type WebsiteBlogLayoutTemplate,
  type WebsiteBlogPost,
  type WebsiteLayoutConfig,
  type WebsiteLayoutRevision,
  type WebsiteNewsroomItem,
  type WebsiteNewsroomKind,
  type WebsitePodcastChapter,
  type WebsitePodcastEpisode,
  type WebsitePublishStatus,
} from "./website-cms-types";

export type QueryFn = <T extends QueryResultRow>(
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<T>>;

export type CmsServiceResponse<T = unknown> = {
  status: number;
  body: T;
};

export const WEBSITE_MEDIA_ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);
export const WEBSITE_MEDIA_MAX_BYTES = 2_500_000;

const blogStatusSchema = z.enum(["draft", "published", "archived"]);
const blogTemplateSchema = z.enum(["editorial", "split-hero", "with-toc"]);

export const websiteBlogUpsertSchema = z.object({
  id: z.string().uuid("Invalid blog post ID.").optional(),
  sourceDraftId: z.string().trim().max(120).nullable().optional(),
  title: z.string().trim().min(2, "Title must be at least 2 characters.").max(220),
  slug: z.string().trim().max(140).optional(),
  excerpt: z.string().trim().max(600).optional(),
  category: z.string().trim().min(1).max(80).optional().default("Engineering"),
  tags: z.array(z.string().trim().min(1).max(50)).max(12).optional().default([]),
  contentMarkdown: z.string().max(250_000).optional().default(""),
  coverImageUrl: z.string().trim().max(1_000).optional().default(""),
  coverImageAlt: z.string().trim().max(240).optional().default(""),
  authorName: z.string().trim().min(1).max(120).optional().default("MeshDefend Editorial"),
  authorRole: z.string().trim().max(140).optional().default("Systems Architecture"),
  authorAvatarUrl: z.string().trim().max(1_000).optional().default(""),
  readTimeMinutes: z.coerce.number().int().min(1).max(90).optional(),
  layoutTemplate: blogTemplateSchema.optional().default("editorial"),
  showToc: z.boolean().optional().default(true),
  isFeatured: z.boolean().optional().default(false),
  allowIndex: z.boolean().optional().default(true),
  seoTitle: z.string().trim().max(220).optional().default(""),
  seoDescription: z.string().trim().max(400).optional().default(""),
  status: blogStatusSchema.optional().default("draft"),
  publishedAt: z.string().trim().max(64).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).max(99999).optional().default(100),
});

const podcastChapterSchema = z.object({
  timeLabel: z.string().trim().min(1).max(16),
  seconds: z.coerce.number().int().min(0).max(86_400),
  title: z.string().trim().min(1).max(140),
});

export const websitePodcastUpsertSchema = z.object({
  id: z.string().uuid("Invalid episode ID.").optional(),
  slug: z.string().trim().max(140).optional(),
  episodeNumber: z.string().trim().min(1).max(20).optional().default("01"),
  title: z.string().trim().min(2, "Episode title must be at least 2 characters.").max(220),
  category: z.string().trim().min(1).max(80).optional().default("Autonomous Operations"),
  guest: z.string().trim().max(180).optional().default("Tejas Pandit"),
  publishedLabel: z.string().trim().max(80).optional().default(""),
  publishedAt: z.string().trim().max(64).nullable().optional(),
  durationLabel: z.string().trim().max(40).optional().default("15 min"),
  youtubeUrl: z.string().trim().min(5, "Provide a valid YouTube video URL or 11-character ID.").max(500),
  thumbnailUrl: z.string().trim().max(1_000).optional().default(""),
  description: z.string().trim().max(2_500).optional().default(""),
  showNotesMarkdown: z.string().max(100_000).optional().default(""),
  chapters: z.array(podcastChapterSchema).max(40).optional().default([]),
  isFeatured: z.boolean().optional().default(false),
  status: blogStatusSchema.optional().default("draft"),
  sortOrder: z.coerce.number().int().min(0).max(99999).optional().default(0),
});

export const websiteNewsroomUpsertSchema = z.object({
  id: z.string().uuid("Invalid newsroom item ID.").optional(),
  kind: z.enum(["announcement", "in_the_news"]),
  title: z.string().trim().min(2, "Title must be at least 2 characters.").max(260),
  dateLabel: z.string().trim().max(80).optional().default(""),
  publication: z.string().trim().max(120).optional().default(""),
  summary: z.string().trim().max(1_000).optional().default(""),
  ctaLabel: z.string().trim().max(80).optional().default("Read announcement"),
  url: z.string().trim().min(1, "Enter a destination URL or site path.").max(1_000),
  status: blogStatusSchema.optional().default("published"),
  sortOrder: z.coerce.number().int().min(0).max(99999).optional().default(100),
});

const resourceNavItemSchema = z.object({
  id: z.string().trim().min(1).max(60),
  label: z.string().trim().min(1).max(80),
  desc: z.string().trim().max(180).optional().default(""),
  href: z.string().trim().min(1).max(240),
  visible: z.boolean(),
  sortOrder: z.coerce.number().int().min(0).max(9999),
});

export const websiteLayoutConfigSchema = z.object({
  chrome: z.object({
    brandName: z.string().trim().min(1).max(80),
    announcementEnabled: z.boolean(),
    announcementText: z.string().trim().max(240),
    announcementCtaLabel: z.string().trim().max(60),
    announcementCtaHref: z.string().trim().max(240),
    showResourcesNav: z.boolean(),
    resourcesNavLabel: z.string().trim().min(1).max(40),
    resourcesItems: z.array(resourceNavItemSchema).min(1).max(12),
    primaryCtaLabel: z.string().trim().min(1).max(60),
    primaryCtaMode: z.enum(["cal", "link"]),
    primaryCtaHref: z.string().trim().max(240),
    footerShowNewsletter: z.boolean(),
    footerShowNavColumns: z.boolean(),
    footerResourcesHeading: z.string().trim().min(1).max(60),
    footerCompanyHeading: z.string().trim().min(1).max(60),
    footerTagline: z.string().trim().max(220),
    footerEmail: z.string().trim().max(160),
  }),
  home: z.object({
    sections: z
      .array(
        z.object({
          id: z.enum([
            "hero",
            "pain",
            "solution",
            "agentMesh",
            "impact",
            "resourcesShowcase",
            "audience",
            "cta",
          ]),
          label: z.string().trim().min(1).max(80),
          visible: z.boolean(),
          order: z.coerce.number().int().min(0).max(9999),
        }),
      )
      .min(1)
      .max(12),
    resourcesShowcase: z.object({
      eyebrow: z.string().trim().max(120),
      heading: z.string().trim().max(200),
      subtitle: z.string().trim().max(400),
      showLatestBlog: z.boolean(),
      showLatestPodcast: z.boolean(),
      maxBlogs: z.coerce.number().int().min(1).max(4),
      maxPodcasts: z.coerce.number().int().min(1).max(3),
    }),
    heroOverrides: z.object({
      eyebrow: z.string().trim().max(160),
      headline: z.string().trim().max(220),
      subheading: z.string().trim().max(400),
      primaryCtaLabel: z.string().trim().max(60),
      secondaryCtaLabel: z.string().trim().max(60),
    }),
    ctaOverrides: z.object({
      eyebrow: z.string().trim().max(160),
      heading: z.string().trim().max(220),
      body: z.string().trim().max(500),
      primaryLabel: z.string().trim().max(60),
      secondaryLabel: z.string().trim().max(60),
    }),
  }),
  blogLayout: z.object({
    showHero: z.boolean(),
    eyebrow: z.string().trim().max(140),
    title: z.string().trim().max(220),
    deck: z.string().trim().max(420),
    showCategoryFilter: z.boolean(),
    showFeaturedSpotlight: z.boolean(),
    gridColumns: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    defaultArticleTemplate: blogTemplateSchema,
    showRelatedPosts: z.boolean(),
    showNewsletterBanner: z.boolean(),
  }),
  podcastLayout: z.object({
    showHero: z.boolean(),
    eyebrow: z.string().trim().max(140),
    title: z.string().trim().max(220),
    subtitle: z.string().trim().max(420),
    showFeaturedCard: z.boolean(),
    showSidebar: z.boolean(),
    showHostCard: z.boolean(),
    hostName: z.string().trim().max(120),
    hostRole: z.string().trim().max(140),
    hostBio: z.string().trim().max(420),
    editorialEmail: z.string().trim().max(160),
    showHighlightsGrid: z.boolean(),
    playerMode: z.enum(["modal", "inline"]),
    episodesPerPage: z.coerce.number().int().min(2).max(20),
  }),
  theme: z.object({
    defaultTheme: z.enum(["light", "dark"]),
    allowThemeToggle: z.boolean(),
  }),
});

export const CREATE_WEBSITE_CMS_DDL = `
CREATE TABLE IF NOT EXISTS website_blog_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_draft_id TEXT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Engineering',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_markdown TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT NOT NULL DEFAULT '',
  cover_image_alt TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT 'MeshDefend Editorial',
  author_role TEXT NOT NULL DEFAULT 'Systems Architecture',
  author_avatar_url TEXT NOT NULL DEFAULT '',
  read_time_minutes INTEGER NOT NULL DEFAULT 5,
  layout_template TEXT NOT NULL DEFAULT 'editorial'
    CHECK (layout_template IN ('editorial', 'split-hero', 'with-toc')),
  show_toc BOOLEAN NOT NULL DEFAULT true,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  allow_index BOOLEAN NOT NULL DEFAULT true,
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  published_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_blog_posts_status_order
  ON website_blog_posts(status, is_featured DESC, sort_order ASC, published_at DESC NULLS LAST, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_website_blog_posts_source_draft
  ON website_blog_posts(source_draft_id)
  WHERE source_draft_id IS NOT NULL AND source_draft_id <> '';

CREATE TABLE IF NOT EXISTS website_podcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  episode_number TEXT NOT NULL DEFAULT '01',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Autonomous Operations',
  guest TEXT NOT NULL DEFAULT 'Tejas Pandit',
  published_label TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  duration_label TEXT NOT NULL DEFAULT '15 min',
  youtube_url TEXT NOT NULL DEFAULT '',
  youtube_id TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  show_notes_markdown TEXT NOT NULL DEFAULT '',
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_podcasts_status_order
  ON website_podcasts(status, is_featured DESC, sort_order ASC, published_at DESC NULLS LAST, created_at DESC);

CREATE TABLE IF NOT EXISTS website_layout_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  draft_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  blogs_seeded BOOLEAN NOT NULL DEFAULT false,
  podcasts_seeded BOOLEAN NOT NULL DEFAULT false,
  newsroom_seeded BOOLEAN NOT NULL DEFAULT false,
  published_version INTEGER NOT NULL DEFAULT 1,
  published_by_oid TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  updated_by_oid TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS website_newsroom_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('announcement', 'in_the_news')),
  title TEXT NOT NULL,
  date_label TEXT NOT NULL DEFAULT '',
  publication TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  cta_label TEXT NOT NULL DEFAULT 'Read announcement',
  url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_newsroom_status_order
  ON website_newsroom_items(status, kind, sort_order ASC, created_at DESC);

ALTER TABLE website_layout_settings
  ADD COLUMN IF NOT EXISTS newsroom_seeded BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS website_layout_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INTEGER NOT NULL,
  config JSONB NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  published_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_layout_revisions_version
  ON website_layout_revisions(version DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS website_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename TEXT NOT NULL DEFAULT 'upload.png',
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  data BYTEA NOT NULL,
  created_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export function buildWebsitePublicCorsHeaders(
  origin: string | null | undefined,
  rawEnv: string | null | undefined = process.env.WEBSITE_ALLOWED_ORIGINS ?? process.env.COMPANY_ALLOWED_ORIGINS,
): Record<string, string> {
  const configured = (rawEnv ?? "*").trim();
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (!configured || configured === "*") {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }

  const allowed = configured
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (allowed.includes("*")) {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }

  const normalizedOrigin = (origin ?? "").trim().replace(/\/+$/, "");
  if (normalizedOrigin) {
    const matched =
      isLoopbackDevOrigin(normalizedOrigin) ||
      allowed.some((c) => c.toLowerCase() === normalizedOrigin.toLowerCase());
    if (matched) {
      headers["Access-Control-Allow-Origin"] = origin!.trim();
    }
  }
  return headers;
}

export function requireWebsiteCmsAccess(
  user: CurrentUser | null,
  action: "read" | "write" | "delete",
): CmsServiceResponse | null {
  if (!user) {
    return { status: 401, body: { error: "Sign in with a MeshDefend workspace account." } };
  }
  if (action === "write" && !canUserEditCompany(user)) {
    return { status: 403, body: { error: "Read-only viewers cannot modify website CMS content." } };
  }
  if (action === "delete" && !canUserDeleteCompany(user)) {
    return { status: 403, body: { error: "Only Admins or Approvers can permanently delete website items." } };
  }
  return null;
}

/** Creates a signed short-lived preview token for viewing draft website layout and posts. */
export function createWebsitePreviewToken(
  secret: string | undefined = process.env.AUTH_SECRET,
  ttlSeconds = 3_600,
): string | null {
  if (!secret) return null;
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac("sha256", secret).update(`website-preview:${exp}`).digest("hex");
  return `${exp}.${sig}`;
}

export function verifyWebsitePreviewToken(
  token: string | null | undefined,
  secret: string | undefined = process.env.AUTH_SECRET,
): boolean {
  if (!token || !secret) return false;
  const parts = token.trim().split(".");
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = createHmac("sha256", secret).update(`website-preview:${exp}`).digest("hex");
  const candidateBuf = Buffer.from(parts[1]!);
  const expectedBuf = Buffer.from(expected);
  return candidateBuf.length === expectedBuf.length && timingSafeEqual(candidateBuf, expectedBuf);
}

function getPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object" || !("code" in err)) return undefined;
  return typeof (err as { code?: unknown }).code === "string"
    ? (err as { code: string }).code
    : undefined;
}

let websiteCmsSeededInProcess = false;

export function resetWebsiteCmsSeedCacheForTest() {
  websiteCmsSeededInProcess = false;
}

export async function ensureWebsiteCmsInitialized(
  runQuery: QueryFn,
  didRunDdl = false,
): Promise<void> {
  if (websiteCmsSeededInProcess) return;
  try {
    const defJson = JSON.stringify(DEFAULT_WEBSITE_LAYOUT_CONFIG);
    await runQuery(
      `INSERT INTO website_layout_settings (id, draft_config, published_config)
       VALUES ('default', $1::jsonb, $1::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [defJson],
    );

    const claimBlogs = await runQuery<{ id: string }>(
      `UPDATE website_layout_settings
          SET blogs_seeded = true
        WHERE id = 'default' AND blogs_seeded = false
        RETURNING id`,
    );
    if ((claimBlogs.rowCount ?? claimBlogs.rows.length) > 0) {
      const existingCount = await runQuery<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM website_blog_posts`,
      );
      if ((existingCount.rows[0]?.cnt ?? 0) === 0) {
        for (const post of DEFAULT_SEED_BLOGS) {
          await runQuery(
            `INSERT INTO website_blog_posts (
               source_draft_id, slug, title, excerpt, category, tags, content_markdown,
               cover_image_url, cover_image_alt, author_name, author_role, author_avatar_url,
               read_time_minutes, layout_template, show_toc, is_featured, allow_index,
               seo_title, seo_description, status, published_at, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::timestamptz,$22)
             ON CONFLICT (slug) DO NOTHING`,
            [
              post.sourceDraftId,
              post.slug,
              post.title,
              post.excerpt,
              post.category,
              JSON.stringify(post.tags),
              post.contentMarkdown,
              post.coverImageUrl,
              post.coverImageAlt,
              post.authorName,
              post.authorRole,
              post.authorAvatarUrl,
              post.readTimeMinutes,
              post.layoutTemplate,
              post.showToc,
              post.isFeatured,
              post.allowIndex,
              post.seoTitle,
              post.seoDescription,
              post.status,
              post.publishedAt,
              post.sortOrder,
            ],
          );
        }
      }
    }

    const claimPodcasts = await runQuery<{ id: string }>(
      `UPDATE website_layout_settings
          SET podcasts_seeded = true
        WHERE id = 'default' AND podcasts_seeded = false
        RETURNING id`,
    );
    if ((claimPodcasts.rowCount ?? claimPodcasts.rows.length) > 0) {
      const existingCount = await runQuery<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM website_podcasts`,
      );
      if ((existingCount.rows[0]?.cnt ?? 0) === 0) {
        for (const ep of DEFAULT_SEED_PODCASTS) {
          await runQuery(
            `INSERT INTO website_podcasts (
               slug, episode_number, title, category, guest, published_label, published_at,
               duration_label, youtube_url, youtube_id, thumbnail_url, description,
               show_notes_markdown, chapters, is_featured, status, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17)
             ON CONFLICT (slug) DO NOTHING`,
            [
              ep.slug,
              ep.episodeNumber,
              ep.title,
              ep.category,
              ep.guest,
              ep.publishedLabel,
              ep.publishedAt,
              ep.durationLabel,
              ep.youtubeUrl,
              ep.youtubeId,
              ep.thumbnailUrl,
              ep.description,
              ep.showNotesMarkdown,
              JSON.stringify(ep.chapters),
              ep.isFeatured,
              ep.status,
              ep.sortOrder,
            ],
          );
        }
      }
    }

    const claimNewsroom = await runQuery<{ id: string }>(
      `UPDATE website_layout_settings
          SET newsroom_seeded = true
        WHERE id = 'default' AND newsroom_seeded = false
        RETURNING id`,
    );
    if ((claimNewsroom.rowCount ?? claimNewsroom.rows.length) > 0) {
      const existingCount = await runQuery<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM website_newsroom_items`,
      );
      if ((existingCount.rows[0]?.cnt ?? 0) === 0) {
        for (const item of DEFAULT_SEED_NEWSROOM) {
          await runQuery(
            `INSERT INTO website_newsroom_items (
               slug, kind, title, date_label, publication, summary, cta_label, url, status, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (slug) DO NOTHING`,
            [
              item.slug,
              item.kind,
              item.title,
              item.dateLabel,
              item.publication,
              item.summary,
              item.ctaLabel,
              item.url,
              item.status,
              item.sortOrder,
            ],
          );
        }
      }
    }

    websiteCmsSeededInProcess = true;
  } catch (err) {
    const code = getPgCode(err);
    if (didRunDdl || (code !== "42P01" && code !== "42703")) throw err;
    await runQuery(CREATE_WEBSITE_CMS_DDL);
    websiteCmsSeededInProcess = false;
    await ensureWebsiteCmsInitialized(runQuery, true);
  }
}

export async function withWebsiteCmsSchema<T>(
  fn: () => Promise<T>,
  runQuery: QueryFn,
): Promise<T> {
  try {
    await ensureWebsiteCmsInitialized(runQuery);
    return await fn();
  } catch (err) {
    const code = getPgCode(err);
    if (code !== "42P01" && code !== "42703") throw err;
    await runQuery(CREATE_WEBSITE_CMS_DDL);
    websiteCmsSeededInProcess = false;
    await ensureWebsiteCmsInitialized(runQuery, true);
    return fn();
  }
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function formatPublishedDateLabel(rawDate: unknown): string {
  if (!rawDate) return "Recent";
  const parsed = new Date(String(rawDate));
  if (Number.isNaN(parsed.getTime())) return "Recent";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function mapBlogRow(row: Record<string, unknown>, includeContent = true): WebsiteBlogPost {
  const readTimeMinutes = Number(row.read_time_minutes ?? 5);
  const publishedIso = row.published_at ? new Date(String(row.published_at)).toISOString() : null;
  const createdIso = row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString();
  const rawMarkdown = String(row.content_markdown ?? "");
  const rawCover = String(row.cover_image_url ?? "");
  const effectiveCover = rawCover || (!includeContent ? extractFirstMarkdownImageUrl(rawMarkdown) : "");
  return {
    id: String(row.id),
    sourceDraftId: row.source_draft_id ? String(row.source_draft_id) : null,
    slug: String(row.slug),
    title: String(row.title),
    excerpt: String(row.excerpt ?? ""),
    category: String(row.category ?? "Engineering"),
    tags: parseJsonArray<string>(row.tags).map(String).filter(Boolean),
    contentMarkdown: includeContent ? rawMarkdown : "",
    coverImageUrl: effectiveCover,
    coverImageAlt: String(row.cover_image_alt ?? ""),
    authorName: String(row.author_name ?? "MeshDefend Editorial"),
    authorRole: String(row.author_role ?? "Systems Architecture"),
    authorAvatarUrl: String(row.author_avatar_url ?? ""),
    readTimeMinutes,
    readTimeLabel: `${readTimeMinutes} min read`,
    layoutTemplate: (row.layout_template as WebsiteBlogLayoutTemplate) || "editorial",
    showToc: row.show_toc !== false,
    isFeatured: Boolean(row.is_featured),
    allowIndex: row.allow_index !== false,
    seoTitle: String(row.seo_title ?? ""),
    seoDescription: String(row.seo_description ?? ""),
    status: (row.status as WebsitePublishStatus) || "draft",
    publishedAt: publishedIso,
    publishedLabel: formatPublishedDateLabel(publishedIso ?? createdIso),
    sortOrder: Number(row.sort_order ?? 100),
    createdAt: createdIso,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

function mapPodcastRow(row: Record<string, unknown>): WebsitePodcastEpisode {
  const youtubeId = String(row.youtube_id ?? "");
  const rawThumb = String(row.thumbnail_url ?? "");
  return {
    id: String(row.id),
    slug: String(row.slug),
    episodeNumber: String(row.episode_number ?? "01"),
    title: String(row.title),
    category: String(row.category ?? "Autonomous Operations"),
    guest: String(row.guest ?? "Tejas Pandit"),
    publishedLabel: String(row.published_label ?? ""),
    publishedAt: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
    durationLabel: String(row.duration_label ?? "15 min"),
    youtubeUrl: String(row.youtube_url ?? (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : "")),
    youtubeId,
    thumbnailUrl: rawThumb || (youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg` : ""),
    description: String(row.description ?? ""),
    showNotesMarkdown: String(row.show_notes_markdown ?? ""),
    chapters: parseJsonArray<WebsitePodcastChapter>(row.chapters),
    isFeatured: Boolean(row.is_featured),
    status: (row.status as WebsitePublishStatus) || "draft",
    sortOrder: Number(row.sort_order ?? 100),
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

function mapNewsroomRow(row: Record<string, unknown>): WebsiteNewsroomItem {
  return {
    id: String(row.id),
    slug: String(row.slug ?? ""),
    kind: row.kind === "in_the_news" ? "in_the_news" : "announcement",
    title: String(row.title ?? ""),
    dateLabel: String(row.date_label ?? ""),
    publication: String(row.publication ?? ""),
    summary: String(row.summary ?? ""),
    ctaLabel: String(row.cta_label || "Read announcement"),
    url: String(row.url ?? ""),
    status: (row.status as WebsitePublishStatus) || "published",
    sortOrder: Number(row.sort_order ?? 100),
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function getPublicWebsiteData(
  runQuery: QueryFn,
  options: { includeContent?: boolean; previewToken?: string | null; slug?: string | null } = {},
): Promise<CmsServiceResponse> {
  return withWebsiteCmsSchema(async () => {
    const isPreview = verifyWebsitePreviewToken(options.previewToken);
    const settingsRes = await runQuery<{
      draft_config: unknown;
      published_config: unknown;
      published_version: number;
    }>(`SELECT draft_config, published_config, published_version FROM website_layout_settings WHERE id = 'default' LIMIT 1`);
    const settingsRow = settingsRes.rows[0];
    const layout = mergeWebsiteLayoutConfig(
      isPreview ? settingsRow?.draft_config : settingsRow?.published_config,
    );

    const statusFilter = isPreview ? `status IN ('published', 'draft')` : `status = 'published'`;
    const slug = (options.slug ?? "").trim();

    if (slug) {
      const singleRes = await runQuery<Record<string, unknown>>(
        `SELECT * FROM website_blog_posts WHERE ${statusFilter} AND slug = $1 LIMIT 1`,
        [slug],
      );
      if (singleRes.rows.length === 0) {
        return { status: 404, body: { error: "Blog not found." } };
      }
      const post = mapBlogRow(singleRes.rows[0]!, true);
      const relatedRes = await runQuery<Record<string, unknown>>(
        `SELECT * FROM website_blog_posts
          WHERE ${statusFilter} AND slug <> $1
          ORDER BY COALESCE(published_at, created_at) DESC, created_at DESC
          LIMIT 12`,
        [slug],
      );
      return {
        status: 200,
        body: {
          ok: true,
          source: "gtm-os",
          preview: isPreview,
          layout,
          post,
          relatedPosts: relatedRes.rows.map((r) => mapBlogRow(r, false)),
        },
      };
    }

    const includeContent = options.includeContent !== false;
    const blogSelect = includeContent
      ? `*`
      : `id, source_draft_id, slug, title, excerpt, category, tags, '' AS content_markdown,
         cover_image_url, cover_image_alt, author_name, author_role, author_avatar_url,
         read_time_minutes, layout_template, show_toc, is_featured, allow_index,
         seo_title, seo_description, status, published_at, sort_order, created_at, updated_at`;

    const [blogsRes, podcastsRes, newsroomRes] = await Promise.all([
      runQuery<Record<string, unknown>>(
        `SELECT ${blogSelect}
           FROM website_blog_posts
          WHERE ${statusFilter}
          ORDER BY COALESCE(published_at, created_at) DESC, created_at DESC`,
      ),
      runQuery<Record<string, unknown>>(
        `SELECT *
           FROM website_podcasts
          WHERE ${statusFilter}
          ORDER BY is_featured DESC, sort_order ASC, published_at DESC NULLS LAST, created_at DESC`,
      ),
      runQuery<Record<string, unknown>>(
        `SELECT *
           FROM website_newsroom_items
          WHERE ${statusFilter}
          ORDER BY sort_order ASC, created_at DESC`,
      ),
    ]);

    return {
      status: 200,
      body: {
        ok: true,
        source: "gtm-os",
        preview: isPreview,
        publishedVersion: Number(settingsRow?.published_version ?? 1),
        layout,
        blogs: blogsRes.rows.map((r) => mapBlogRow(r, includeContent)),
        podcasts: podcastsRes.rows.map(mapPodcastRow),
        newsroom: newsroomRes.rows.map(mapNewsroomRow),
      },
    };
  }, runQuery);
}

export async function listAdminWebsiteBlogs(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "read");
  if (denied) return denied;
  return withWebsiteCmsSchema(async () => {
    const res = await runQuery<Record<string, unknown>>(
      `SELECT *
         FROM website_blog_posts
        ORDER BY CASE status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
                 COALESCE(published_at, created_at) DESC, updated_at DESC`,
    );
    return { status: 200, body: { ok: true, blogs: res.rows.map((r) => mapBlogRow(r, true)) } };
  }, runQuery);
}

export async function upsertWebsiteBlog(
  user: CurrentUser | null,
  rawBody: unknown,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;

  const parsed = websiteBlogUpsertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || "Invalid blog payload." } };
  }
  const d = parsed.data;
  const slug = slugifyWebsiteValue(d.slug || d.title, "dispatch");
  const excerpt = (d.excerpt ?? "").trim() || deriveExcerptFromMarkdown(d.contentMarkdown);
  const readTimeMinutes = d.readTimeMinutes ?? estimateReadTimeMinutes(d.contentMarkdown);
  const rawCover = sanitizeWebsiteUrl(d.coverImageUrl, { allowRelative: true });
  const coverImageUrl = /^\/images\/blog-[1-4]\.jpg$/i.test(rawCover) ? "" : rawCover;
  const rawAvatar = sanitizeWebsiteUrl(d.authorAvatarUrl, { allowRelative: true });
  const authorAvatarUrl = rawAvatar === "/images/author-marcus.jpg" ? "" : rawAvatar;
  const sourceDraftId = d.sourceDraftId?.trim() || null;

  return withWebsiteCmsSchema(async () => {
    let targetId = d.id ?? null;
    if (!targetId && sourceDraftId) {
      const existingByDraft = await runQuery<{ id: string }>(
        `SELECT id FROM website_blog_posts WHERE source_draft_id = $1 LIMIT 1`,
        [sourceDraftId],
      );
      targetId = existingByDraft.rows[0]?.id ?? null;
    }

    let resolvedSlug = slug;
    if (!targetId) {
      const slugCheck = await runQuery<{ slug: string }>(
        `SELECT slug FROM website_blog_posts WHERE slug = $1 OR slug LIKE $2`,
        [slug, `${slug}-%`],
      );
      const taken = new Set(slugCheck.rows.map((r) => String(r.slug)));
      if (taken.has(resolvedSlug)) {
        let suffix = 2;
        while (taken.has(`${slug}-${suffix}`)) suffix += 1;
        resolvedSlug = `${slug}-${suffix}`;
      }
    }

    if (d.isFeatured && d.status === "published") {
      await runQuery(`UPDATE website_blog_posts SET is_featured = false WHERE is_featured = true`);
    }

    const publishedAtExpr =
      d.publishedAt && !Number.isNaN(Date.parse(d.publishedAt))
        ? new Date(d.publishedAt).toISOString()
        : d.status === "published"
          ? new Date().toISOString()
          : null;

    if (targetId) {
      const updated = await runQuery<Record<string, unknown>>(
        `UPDATE website_blog_posts
            SET slug = $2,
                title = $3,
                excerpt = $4,
                category = $5,
                tags = $6::jsonb,
                content_markdown = $7,
                cover_image_url = $8,
                cover_image_alt = $9,
                author_name = $10,
                author_role = $11,
                author_avatar_url = $12,
                read_time_minutes = $13,
                layout_template = $14,
                show_toc = $15,
                is_featured = $16,
                allow_index = $17,
                seo_title = $18,
                seo_description = $19,
                status = $20,
                published_at = COALESCE(published_at, $21::timestamptz),
                sort_order = $22,
                updated_by_oid = $23,
                updated_at = now()
          WHERE id = $1::uuid
          RETURNING *`,
        [
          targetId,
          slug,
          d.title,
          excerpt,
          d.category,
          JSON.stringify(d.tags),
          d.contentMarkdown,
          coverImageUrl,
          d.coverImageAlt,
          d.authorName,
          d.authorRole,
          authorAvatarUrl,
          readTimeMinutes,
          d.layoutTemplate,
          d.showToc,
          d.isFeatured,
          d.allowIndex,
          d.seoTitle,
          d.seoDescription,
          d.status,
          publishedAtExpr,
          d.sortOrder,
          user!.oid,
        ],
      );
      if (updated.rows.length === 0) {
        return { status: 404, body: { error: "Blog post not found." } };
      }
      if (d.status === "published") void triggerWebsiteDeployWebhook();
      return { status: 200, body: { ok: true, blog: mapBlogRow(updated.rows[0]!, true) } };
    }

    const inserted = await runQuery<Record<string, unknown>>(
      `INSERT INTO website_blog_posts (
         source_draft_id, slug, title, excerpt, category, tags, content_markdown,
         cover_image_url, cover_image_alt, author_name, author_role, author_avatar_url,
         read_time_minutes, layout_template, show_toc, is_featured, allow_index,
         seo_title, seo_description, status, published_at, sort_order, created_by_oid, updated_by_oid
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::timestamptz,$22,$23,$23)
       RETURNING *`,
      [
        sourceDraftId,
        resolvedSlug,
        d.title,
        excerpt,
        d.category,
        JSON.stringify(d.tags),
        d.contentMarkdown,
        coverImageUrl,
        d.coverImageAlt,
        d.authorName,
        d.authorRole,
        authorAvatarUrl,
        readTimeMinutes,
        d.layoutTemplate,
        d.showToc,
        d.isFeatured,
        d.allowIndex,
        d.seoTitle,
        d.seoDescription,
        d.status,
        publishedAtExpr,
        d.sortOrder,
        user!.oid,
      ],
    );
    if (d.status === "published") void triggerWebsiteDeployWebhook();
    return { status: 201, body: { ok: true, blog: mapBlogRow(inserted.rows[0]!, true) } };
  }, runQuery).catch((err: unknown) => {
    if (getPgCode(err) === "23505") {
      return { status: 409, body: { error: `A blog post with slug "${slug}" already exists.` } };
    }
    throw err;
  });
}

export async function deleteWebsiteBlog(
  user: CurrentUser | null,
  rawId: string | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "delete");
  if (denied) return denied;
  const idParsed = z.string().uuid("Invalid blog ID.").safeParse(rawId);
  if (!idParsed.success) return { status: 400, body: { error: "Invalid blog ID." } };
  return withWebsiteCmsSchema(async () => {
    const del = await runQuery<{ id: string }>(
      `DELETE FROM website_blog_posts WHERE id = $1::uuid RETURNING id`,
      [idParsed.data],
    );
    if (del.rows.length === 0) return { status: 404, body: { error: "Blog post not found." } };
    return { status: 200, body: { ok: true, deletedId: idParsed.data } };
  }, runQuery);
}

export async function listAdminWebsitePodcasts(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "read");
  if (denied) return denied;
  return withWebsiteCmsSchema(async () => {
    const res = await runQuery<Record<string, unknown>>(
      `SELECT *
         FROM website_podcasts
        ORDER BY CASE status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
                 is_featured DESC, sort_order ASC, updated_at DESC`,
    );
    return { status: 200, body: { ok: true, podcasts: res.rows.map(mapPodcastRow) } };
  }, runQuery);
}

export async function upsertWebsitePodcast(
  user: CurrentUser | null,
  rawBody: unknown,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;

  const parsed = websitePodcastUpsertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || "Invalid podcast payload." } };
  }
  const d = parsed.data;
  const youtubeId = parseYoutubeVideoId(d.youtubeUrl);
  if (!youtubeId) {
    return { status: 400, body: { error: "Could not extract a valid 11-character YouTube video ID." } };
  }

  const slug = slugifyWebsiteValue(d.slug || `ep-${d.episodeNumber}-${d.title}`, `ep-${youtubeId.toLowerCase()}`);
  const canonicalYoutubeUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const thumbnailUrl =
    sanitizeWebsiteUrl(d.thumbnailUrl, { allowRelative: true }) ||
    `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;

  const parsedLabelMs = d.publishedLabel.trim() ? Date.parse(d.publishedLabel.trim()) : Number.NaN;
  const publishedAtIso =
    d.publishedAt && !Number.isNaN(Date.parse(d.publishedAt))
      ? new Date(d.publishedAt).toISOString()
      : !Number.isNaN(parsedLabelMs)
        ? new Date(parsedLabelMs).toISOString()
        : d.status === "published"
          ? new Date().toISOString()
          : null;
  const publishedLabel =
    d.publishedLabel.trim() ||
    new Date(publishedAtIso ?? Date.now()).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });

  return withWebsiteCmsSchema(async () => {
    if (d.isFeatured && d.status === "published") {
      await runQuery(`UPDATE website_podcasts SET is_featured = false WHERE is_featured = true`);
    }

    if (d.id) {
      const updated = await runQuery<Record<string, unknown>>(
        `UPDATE website_podcasts
            SET slug = $2,
                episode_number = $3,
                title = $4,
                category = $5,
                guest = $6,
                published_label = $7,
                published_at = COALESCE($8::timestamptz, published_at),
                duration_label = $9,
                youtube_url = $10,
                youtube_id = $11,
                thumbnail_url = $12,
                description = $13,
                show_notes_markdown = $14,
                chapters = $15::jsonb,
                is_featured = $16,
                status = $17,
                sort_order = $18,
                updated_by_oid = $19,
                updated_at = now()
          WHERE id = $1::uuid
          RETURNING *`,
        [
          d.id,
          slug,
          d.episodeNumber,
          d.title,
          d.category,
          d.guest,
          publishedLabel,
          publishedAtIso,
          d.durationLabel || "15 min",
          canonicalYoutubeUrl,
          youtubeId,
          thumbnailUrl,
          d.description,
          d.showNotesMarkdown,
          JSON.stringify(d.chapters),
          d.isFeatured,
          d.status,
          d.sortOrder,
          user!.oid,
        ],
      );
      if (updated.rows.length === 0) return { status: 404, body: { error: "Podcast episode not found." } };
      if (d.status === "published") void triggerWebsiteDeployWebhook();
      return { status: 200, body: { ok: true, podcast: mapPodcastRow(updated.rows[0]!) } };
    }

    const inserted = await runQuery<Record<string, unknown>>(
      `INSERT INTO website_podcasts (
         slug, episode_number, title, category, guest, published_label, published_at,
         duration_label, youtube_url, youtube_id, thumbnail_url, description,
         show_notes_markdown, chapters, is_featured, status, sort_order, created_by_oid, updated_by_oid
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$18)
       RETURNING *`,
      [
        slug,
        d.episodeNumber,
        d.title,
        d.category,
        d.guest,
        publishedLabel,
        publishedAtIso,
        d.durationLabel || "15 min",
        canonicalYoutubeUrl,
        youtubeId,
        thumbnailUrl,
        d.description,
        d.showNotesMarkdown,
        JSON.stringify(d.chapters),
        d.isFeatured,
        d.status,
        d.sortOrder,
        user!.oid,
      ],
    );
    if (d.status === "published") void triggerWebsiteDeployWebhook();
    return { status: 201, body: { ok: true, podcast: mapPodcastRow(inserted.rows[0]!) } };
  }, runQuery).catch((err: unknown) => {
    if (getPgCode(err) === "23505") {
      return { status: 409, body: { error: `An episode with slug "${slug}" already exists.` } };
    }
    throw err;
  });
}

export async function deleteWebsitePodcast(
  user: CurrentUser | null,
  rawId: string | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "delete");
  if (denied) return denied;
  const idParsed = z.string().uuid("Invalid episode ID.").safeParse(rawId);
  if (!idParsed.success) return { status: 400, body: { error: "Invalid episode ID." } };
  return withWebsiteCmsSchema(async () => {
    const del = await runQuery<{ id: string }>(
      `DELETE FROM website_podcasts WHERE id = $1::uuid RETURNING id`,
      [idParsed.data],
    );
    if (del.rows.length === 0) return { status: 404, body: { error: "Podcast episode not found." } };
    return { status: 200, body: { ok: true, deletedId: idParsed.data } };
  }, runQuery);
}

export async function listAdminWebsiteNewsroomItems(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "read");
  if (denied) return denied;
  return withWebsiteCmsSchema(async () => {
    const res = await runQuery<Record<string, unknown>>(
      `SELECT *
         FROM website_newsroom_items
        ORDER BY CASE status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END,
                 kind ASC, sort_order ASC, created_at DESC`,
    );
    return { status: 200, body: { ok: true, items: res.rows.map(mapNewsroomRow) } };
  }, runQuery);
}

export async function upsertWebsiteNewsroomItem(
  user: CurrentUser | null,
  rawBody: unknown,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;

  const parsed = websiteNewsroomUpsertSchema.safeParse(rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || "Invalid newsroom payload." } };
  }
  const d = parsed.data;
  const cleanUrl = sanitizeWebsiteUrl(d.url, { allowRelative: true });
  if (!cleanUrl) {
    return {
      status: 400,
      body: { error: "URL must start with https://, http://, or /." },
    };
  }
  const isPress = d.kind === "in_the_news";
  const publication = isPress ? d.publication.trim() : d.publication.trim() || "MeshDefend";
  if (isPress && !publication) {
    return { status: 400, body: { error: "Publication name is required for In the News coverage." } };
  }
  const summary = isPress ? "" : d.summary.trim();
  const ctaLabel = isPress ? "Read coverage" : d.ctaLabel.trim() || "Read announcement";
  const dateLabel =
    d.dateLabel.trim() ||
    new Date().toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    });

  return withWebsiteCmsSchema(async () => {
    if (d.id) {
      const updated = await runQuery<Record<string, unknown>>(
        `UPDATE website_newsroom_items
            SET kind = $2,
                title = $3,
                date_label = $4,
                publication = $5,
                summary = $6,
                cta_label = $7,
                url = $8,
                status = $9,
                sort_order = $10,
                updated_by_oid = $11,
                updated_at = now()
          WHERE id = $1::uuid
          RETURNING *`,
        [
          d.id,
          d.kind,
          d.title,
          dateLabel,
          publication,
          summary,
          ctaLabel,
          cleanUrl,
          d.status,
          d.sortOrder,
          user!.oid,
        ],
      );
      if (updated.rows.length === 0) return { status: 404, body: { error: "Newsroom item not found." } };
      if (d.status === "published") void triggerWebsiteDeployWebhook();
      return { status: 200, body: { ok: true, item: mapNewsroomRow(updated.rows[0]!) } };
    }

    const generatedSlug = `${slugifyWebsiteValue(d.title, d.kind, 80)}-${randomUUID().slice(0, 6)}`;
    const inserted = await runQuery<Record<string, unknown>>(
      `INSERT INTO website_newsroom_items (
         slug, kind, title, date_label, publication, summary, cta_label, url,
         status, sort_order, created_by_oid, updated_by_oid
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)
       RETURNING *`,
      [
        generatedSlug,
        d.kind,
        d.title,
        dateLabel,
        publication,
        summary,
        ctaLabel,
        cleanUrl,
        d.status,
        d.sortOrder,
        user!.oid,
      ],
    );
    if (d.status === "published") void triggerWebsiteDeployWebhook();
    return { status: 201, body: { ok: true, item: mapNewsroomRow(inserted.rows[0]!) } };
  }, runQuery);
}

export async function deleteWebsiteNewsroomItem(
  user: CurrentUser | null,
  rawId: string | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "delete");
  if (denied) return denied;
  const idParsed = z.string().uuid("Invalid newsroom item ID.").safeParse(rawId);
  if (!idParsed.success) return { status: 400, body: { error: "Invalid newsroom item ID." } };
  return withWebsiteCmsSchema(async () => {
    const del = await runQuery<{ id: string }>(
      `DELETE FROM website_newsroom_items WHERE id = $1::uuid RETURNING id`,
      [idParsed.data],
    );
    if (del.rows.length === 0) return { status: 404, body: { error: "Newsroom item not found." } };
    return { status: 200, body: { ok: true, deletedId: idParsed.data } };
  }, runQuery);
}

/** Auto-hydrates YouTube video title, thumbnail, channel, duration & chapters using oEmbed + optional YOUTUBE_API_KEY. */
export async function fetchYoutubeMetadata(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CmsServiceResponse> {
  const youtubeId = parseYoutubeVideoId(rawUrl);
  if (!youtubeId) {
    return { status: 400, body: { error: "Enter a valid YouTube video URL or 11-character video ID." } };
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${youtubeId}`;
  const fallbackThumb = `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
  let title = "";
  let channelName = "";
  let thumbnailUrl = fallbackThumb;
  let durationLabel = "";
  let description = "";
  let publishedAt: string | null = null;
  let chapters: WebsitePodcastChapter[] = [];

  try {
    const oembedRes = await fetchImpl(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
      { signal: AbortSignal.timeout(5_000) },
    );
    if (oembedRes.ok) {
      const oembed = (await oembedRes.json()) as Record<string, unknown>;
      if (typeof oembed.title === "string") title = oembed.title.trim();
      if (typeof oembed.author_name === "string") channelName = oembed.author_name.trim();
      if (typeof oembed.thumbnail_url === "string") {
        thumbnailUrl = sanitizeWebsiteUrl(oembed.thumbnail_url) || fallbackThumb;
      }
    }
  } catch {
    // Non-fatal fallback
  }

  const ytKey = process.env.YOUTUBE_API_KEY?.trim();
  if (ytKey) {
    try {
      const apiRes = await fetchImpl(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&id=${encodeURIComponent(youtubeId)}&key=${encodeURIComponent(ytKey)}`,
        { signal: AbortSignal.timeout(5_000) },
      );
      if (apiRes.ok) {
        const apiJson = (await apiRes.json()) as { items?: Array<Record<string, unknown>> };
        const item = apiJson.items?.[0];
        const snippet = (item?.snippet ?? {}) as Record<string, unknown>;
        const details = (item?.contentDetails ?? {}) as Record<string, unknown>;
        if (typeof snippet.title === "string" && snippet.title.trim()) title = snippet.title.trim();
        if (typeof snippet.description === "string") {
          description = snippet.description.trim();
          chapters = extractChaptersFromDescription(description);
        }
        if (typeof snippet.publishedAt === "string") publishedAt = snippet.publishedAt;
        if (typeof details.duration === "string") {
          durationLabel = parseYoutubeDurationIso(details.duration);
        }
      }
    } catch {
      // Non-fatal fallback to oEmbed
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      youtubeId,
      youtubeUrl: canonicalUrl,
      title,
      channelName,
      thumbnailUrl,
      durationLabel,
      description,
      publishedAt,
      chapters,
      usedApiKey: Boolean(ytKey),
    },
  };
}

export async function getAdminWebsiteLayoutState(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "read");
  if (denied) return denied;
  return withWebsiteCmsSchema(async () => {
    const [settingsRes, revsRes] = await Promise.all([
      runQuery<{
        draft_config: unknown;
        published_config: unknown;
        published_version: number;
        published_at: string | null;
        updated_at: string;
      }>(
        `SELECT draft_config, published_config, published_version, published_at::text, updated_at::text
           FROM website_layout_settings
          WHERE id = 'default'
          LIMIT 1`,
      ),
      runQuery<{
        id: string;
        version: number;
        config: unknown;
        note: string;
        published_by_oid: string;
        created_at: string;
      }>(
        `SELECT id::text, version, config, note, published_by_oid, created_at::text
           FROM website_layout_revisions
          ORDER BY version DESC, created_at DESC
          LIMIT 15`,
      ),
    ]);
    const row = settingsRes.rows[0];
    const revisions: WebsiteLayoutRevision[] = revsRes.rows.map((r) => ({
      id: r.id,
      version: r.version,
      config: mergeWebsiteLayoutConfig(r.config),
      note: r.note,
      publishedByOid: r.published_by_oid,
      createdAt: r.created_at,
    }));

    return {
      status: 200,
      body: {
        ok: true,
        draftConfig: mergeWebsiteLayoutConfig(row?.draft_config),
        publishedConfig: mergeWebsiteLayoutConfig(row?.published_config),
        publishedVersion: Number(row?.published_version ?? 1),
        publishedAt: row?.published_at ?? null,
        updatedAt: row?.updated_at ?? new Date().toISOString(),
        previewToken: createWebsitePreviewToken(),
        revisions,
        deployHookConfigured: Boolean(
          process.env.WEBSITE_DEPLOY_HOOK_URL || process.env.GITHUB_WEBSITE_DISPATCH_TOKEN,
        ),
      },
    };
  }, runQuery);
}

export async function saveWebsiteDraftLayout(
  user: CurrentUser | null,
  rawConfig: unknown,
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;
  const parsed = websiteLayoutConfigSchema.safeParse(rawConfig);
  if (!parsed.success) {
    return { status: 400, body: { error: parsed.error.issues[0]?.message || "Invalid website layout config." } };
  }
  const normalized = mergeWebsiteLayoutConfig(parsed.data);

  return withWebsiteCmsSchema(async () => {
    const res = await runQuery<{ updated_at: string }>(
      `UPDATE website_layout_settings
          SET draft_config = $1::jsonb,
              updated_by_oid = $2,
              updated_at = now()
        WHERE id = 'default'
        RETURNING updated_at::text`,
      [JSON.stringify(normalized), user!.oid],
    );
    return {
      status: 200,
      body: {
        ok: true,
        draftConfig: normalized,
        updatedAt: res.rows[0]?.updated_at ?? new Date().toISOString(),
        previewToken: createWebsitePreviewToken(),
      },
    };
  }, runQuery);
}

export async function publishWebsiteLayout(
  user: CurrentUser | null,
  options: { note?: string; config?: unknown; rollbackRevisionId?: string },
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;

  return withWebsiteCmsSchema(async () => {
    let configToPublish: WebsiteLayoutConfig;
    if (options.rollbackRevisionId) {
      const revCheck = z.string().uuid().safeParse(options.rollbackRevisionId);
      if (!revCheck.success) return { status: 400, body: { error: "Invalid revision ID." } };
      const revRes = await runQuery<{ config: unknown; version: number }>(
        `SELECT config, version FROM website_layout_revisions WHERE id = $1::uuid LIMIT 1`,
        [revCheck.data],
      );
      if (revRes.rows.length === 0) return { status: 404, body: { error: "Revision not found." } };
      configToPublish = mergeWebsiteLayoutConfig(revRes.rows[0]!.config);
    } else if (options.config !== undefined) {
      const parsed = websiteLayoutConfigSchema.safeParse(options.config);
      if (!parsed.success) {
        return { status: 400, body: { error: parsed.error.issues[0]?.message || "Invalid layout payload." } };
      }
      configToPublish = mergeWebsiteLayoutConfig(parsed.data);
    } else {
      const draftRes = await runQuery<{ draft_config: unknown }>(
        `SELECT draft_config FROM website_layout_settings WHERE id = 'default' LIMIT 1`,
      );
      configToPublish = mergeWebsiteLayoutConfig(draftRes.rows[0]?.draft_config);
    }

    const updated = await runQuery<{ published_version: number; published_at: string }>(
      `UPDATE website_layout_settings
          SET draft_config = $1::jsonb,
              published_config = $1::jsonb,
              published_version = published_version + 1,
              published_by_oid = $2,
              published_at = now(),
              updated_by_oid = $2,
              updated_at = now()
        WHERE id = 'default'
        RETURNING published_version, published_at::text`,
      [JSON.stringify(configToPublish), user!.oid],
    );
    const version = Number(updated.rows[0]?.published_version ?? 1);
    const note = (options.note ?? (options.rollbackRevisionId ? "Rollback restore" : "Published layout update"))
      .trim()
      .slice(0, 180);

    await runQuery(
      `INSERT INTO website_layout_revisions (version, config, note, published_by_oid)
       VALUES ($1, $2::jsonb, $3, $4)`,
      [version, JSON.stringify(configToPublish), note, user!.oid],
    );

    const deployTriggered = await triggerWebsiteDeployWebhook();
    return {
      status: 200,
      body: {
        ok: true,
        publishedVersion: version,
        publishedConfig: configToPublish,
        publishedAt: updated.rows[0]?.published_at ?? new Date().toISOString(),
        deployTriggered,
      },
    };
  }, runQuery);
}

/** Stores validated media in Supabase Storage when configured, with automatic PostgreSQL BYTEA fallback. */
export async function storeWebsiteMediaAsset(
  user: CurrentUser | null,
  input: {
    filename: string;
    contentType: string;
    bytes: Buffer;
    publicOrigin?: string;
  },
  runQuery: QueryFn,
): Promise<CmsServiceResponse> {
  const denied = requireWebsiteCmsAccess(user, "write");
  if (denied) return denied;

  const contentType = input.contentType.split(";")[0]!.trim().toLowerCase();
  if (!WEBSITE_MEDIA_ALLOWED_TYPES.has(contentType)) {
    return { status: 400, body: { error: "Only JPEG, PNG, WebP, GIF, and AVIF images are allowed." } };
  }
  if (input.bytes.length === 0 || input.bytes.length > WEBSITE_MEDIA_MAX_BYTES) {
    return { status: 400, body: { error: "Image must be non-empty and under 2.5 MB." } };
  }

  const safeName = slugifyWebsiteValue(input.filename.replace(/\.[^.]+$/, ""), "asset", 60);
  const ext = contentType === "image/jpeg" ? "jpg" : contentType.replace("image/", "");
  const objectName = `${Date.now()}-${safeName}.${ext}`;

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const supabaseSecret = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "").trim();

  if (supabaseUrl && supabaseSecret) {
    try {
      const bucket = "website-media";
      const uploadRes = await fetch(`${supabaseUrl}/storage/v1/object/${bucket}/${objectName}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${supabaseSecret}`,
          apikey: supabaseSecret,
          "Content-Type": contentType,
          "x-upsert": "true",
        },
        body: new Uint8Array(input.bytes),
        signal: AbortSignal.timeout(8_000),
      });
      if (uploadRes.ok) {
        const publicUrl = `${supabaseUrl}/storage/v1/object/public/${bucket}/${objectName}`;
        return {
          status: 201,
          body: { ok: true, storage: "supabase", url: publicUrl, filename: objectName },
        };
      }
    } catch {
      // Fall through seamlessly to PostgreSQL BYTEA media storage.
    }
  }

  return withWebsiteCmsSchema(async () => {
    const inserted = await runQuery<{ id: string }>(
      `INSERT INTO website_media (filename, content_type, byte_size, data, created_by_oid)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id::text`,
      [objectName, contentType, input.bytes.length, input.bytes, user!.oid],
    );
    const id = inserted.rows[0]!.id;
    const base = (input.publicOrigin ?? "").replace(/\/+$/, "");
    const url = `${base}/api/website/media?id=${encodeURIComponent(id)}`;
    return {
      status: 201,
      body: { ok: true, storage: "postgres", id, url, filename: objectName },
    };
  }, runQuery);
}

export async function getWebsiteMediaAsset(
  rawId: string | null,
  runQuery: QueryFn,
): Promise<{ status: number; contentType?: string; data?: Buffer; error?: string }> {
  const idParsed = z.string().uuid().safeParse(rawId);
  if (!idParsed.success) return { status: 400, error: "Invalid media ID." };
  return withWebsiteCmsSchema(async () => {
    const res = await runQuery<{ content_type: string; data: Buffer }>(
      `SELECT content_type, data FROM website_media WHERE id = $1::uuid LIMIT 1`,
      [idParsed.data],
    );
    const row = res.rows[0];
    if (!row) return { status: 404, error: "Media asset not found." };
    return { status: 200, contentType: row.content_type, data: row.data };
  }, runQuery);
}

/** Optional non-blocking static rebuild hook (Cloudflare Deploy Hook or GitHub repository_dispatch). */
export async function triggerWebsiteDeployWebhook(): Promise<boolean> {
  const hookUrl = process.env.WEBSITE_DEPLOY_HOOK_URL?.trim();
  if (hookUrl) {
    try {
      const res = await fetch(hookUrl, {
        method: "POST",
        signal: AbortSignal.timeout(4_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  const ghToken = process.env.GITHUB_WEBSITE_DISPATCH_TOKEN?.trim();
  const ghRepo = process.env.GITHUB_WEBSITE_REPO?.trim();
  if (ghToken && ghRepo) {
    try {
      const res = await fetch(`https://api.github.com/repos/${ghRepo}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ghToken}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ event_type: "website-cms-publish" }),
        signal: AbortSignal.timeout(4_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
  return false;
}

import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WEBSITE_LAYOUT_CONFIG,
  deriveExcerptFromMarkdown,
  estimateReadTimeMinutes,
  extractChaptersFromDescription,
  getDefaultWebsiteBlogCover,
  mergeWebsiteLayoutConfig,
  parseYoutubeDurationIso,
  parseYoutubeVideoId,
  sanitizeWebsiteUrl,
} from "./website-cms-types";
import {
  buildWebsitePublicCorsHeaders,
  createWebsitePreviewToken,
  deleteWebsiteNewsroomItem,
  fetchYoutubeMetadata,
  getPublicWebsiteData,
  listAdminWebsiteNewsroomItems,
  requireWebsiteCmsAccess,
  resetWebsiteCmsSeedCacheForTest,
  upsertWebsiteBlog,
  upsertWebsiteNewsroomItem,
  upsertWebsitePodcast,
  verifyWebsitePreviewToken,
  type QueryFn,
} from "./website-cms";
import { markdownToTipTapDoc, tipTapDocToMarkdown } from "./personal-notes-utils";
import type { CurrentUser } from "./types";

const adminUser: CurrentUser = {
  oid: "admin-1",
  name: "Aaryan Upadhyay",
  email: "aaryan@meshdefend.ai",
  department: "Leadership",
  roles: ["admin"],
};

const viewerUser: CurrentUser = {
  oid: "viewer-1",
  name: "Read Only",
  email: "viewer@meshdefend.ai",
  department: "GTM",
  roles: ["viewer"],
};

test("YouTube ID, ISO duration, and chapter timestamp parsers extract metadata accurately", () => {
  assert.equal(parseYoutubeVideoId("P8Pb90RkOUY"), "P8Pb90RkOUY");
  assert.equal(parseYoutubeVideoId("https://www.youtube.com/watch?v=0Nth0uYx5Vk&t=12s"), "0Nth0uYx5Vk");
  assert.equal(parseYoutubeVideoId("https://youtu.be/2A46u6gUETc?si=xyz"), "2A46u6gUETc");
  assert.equal(parseYoutubeVideoId("https://www.youtube.com/live/P8Pb90RkOUY"), "P8Pb90RkOUY");
  assert.equal(parseYoutubeVideoId("https://www.youtube.com/shorts/0Nth0uYx5Vk"), "0Nth0uYx5Vk");
  assert.equal(parseYoutubeVideoId("https://evil.example.com/watch?v=123"), "");

  assert.equal(parseYoutubeDurationIso("PT11M18S"), "11 min");
  assert.equal(parseYoutubeDurationIso("PT1H5M40S"), "1 hr 6 min");

  const chapters = extractChaptersFromDescription([
    "00:00 Intro",
    "04:12 - Cleanroom Validation",
    "1:02:10 Q&A Wrap Up",
  ].join("\n"));
  assert.equal(chapters.length, 3);
  assert.deepEqual(chapters[1], { timeLabel: "04:12", seconds: 252, title: "Cleanroom Validation" });
  assert.deepEqual(chapters[2], { timeLabel: "1:02:10", seconds: 3730, title: "Q&A Wrap Up" });
});

test("sanitizeWebsiteUrl allows http/https and optional safe relative paths while rejecting XSS URIs", () => {
  assert.equal(sanitizeWebsiteUrl("https://meshdefend.ai/blog"), "https://meshdefend.ai/blog");
  assert.equal(sanitizeWebsiteUrl("/resources/blog", { allowRelative: true }), "/resources/blog");
  assert.equal(sanitizeWebsiteUrl("//evil.com/steal", { allowRelative: true }), "");
  assert.equal(sanitizeWebsiteUrl("javascript:alert(1)", { allowRelative: true }), "");
  assert.equal(sanitizeWebsiteUrl("data:text/html,<script>", { allowRelative: true }), "");
  assert.equal(estimateReadTimeMinutes("word ".repeat(440)), 2);
  assert.ok(deriveExcerptFromMarkdown("# Title\n\nFirst **real** paragraph with [link](https://x.com).").includes("First real paragraph"));
});

test("Preview tokens fail closed without secret or expired timestamp and verify cleanly when valid", () => {
  const token = createWebsitePreviewToken("test-secret-123", 600);
  assert.ok(token);
  assert.equal(verifyWebsitePreviewToken(token, "test-secret-123"), true);
  assert.equal(verifyWebsitePreviewToken(token, "wrong-secret"), false);
  assert.equal(verifyWebsitePreviewToken(token, undefined), false);

  const expired = createWebsitePreviewToken("test-secret-123", -5);
  assert.equal(verifyWebsitePreviewToken(expired, "test-secret-123"), false);
});

test("CORS header builder and RBAC checks enforce least privilege", () => {
  const restricted = buildWebsitePublicCorsHeaders("https://www.meshdefend.ai", "https://www.meshdefend.ai");
  assert.equal(restricted["Access-Control-Allow-Origin"], "https://www.meshdefend.ai");

  const denied = buildWebsitePublicCorsHeaders("https://evil.example", "https://www.meshdefend.ai");
  assert.equal(denied["Access-Control-Allow-Origin"], undefined);

  assert.equal(requireWebsiteCmsAccess(null, "read")?.status, 401);
  assert.equal(requireWebsiteCmsAccess(viewerUser, "write")?.status, 403);
  assert.equal(requireWebsiteCmsAccess(adminUser, "delete"), null);
});

test("mergeWebsiteLayoutConfig preserves defaults and sorts sections by order", () => {
  const merged = mergeWebsiteLayoutConfig({
    home: {
      sections: [
        { id: "resourcesShowcase", label: "Featured Resources", visible: true, order: 5 },
        { id: "hero", label: "Hero Stage", visible: true, order: 10 },
      ],
    },
    blogLayout: { gridColumns: 2 },
  });
  assert.equal(merged.home.sections[0]!.id, "resourcesShowcase");
  assert.equal(merged.blogLayout.gridColumns, 2);
  assert.equal(merged.home.sections.length, DEFAULT_WEBSITE_LAYOUT_CONFIG.home.sections.length);
});

test("fetchYoutubeMetadata hydrates via oEmbed and upsert helpers validate inputs", async () => {
  const ytOut = await fetchYoutubeMetadata(
    "https://youtu.be/P8Pb90RkOUY",
    (async () => ({
      ok: true,
      json: async () => ({
        title: "The False Green Epidemic",
        author_name: "MeshDefend",
        thumbnail_url: "https://i.ytimg.com/vi/P8Pb90RkOUY/hqdefault.jpg",
      }),
    })) as unknown as typeof fetch,
  );
  assert.equal(ytOut.status, 200);
  assert.equal((ytOut.body as any).youtubeId, "P8Pb90RkOUY");
  assert.equal((ytOut.body as any).title, "The False Green Epidemic");

  resetWebsiteCmsSeedCacheForTest();
  const mockDb: QueryFn = (async (sql: string) => {
    if (sql.includes("UPDATE website_layout_settings") || sql.includes("SELECT count")) {
      return { rows: [{ cnt: 1 }], rowCount: 0 } as any;
    }
    if (sql.includes("INSERT INTO website_blog_posts")) {
      return {
        rows: [{
          id: "00000000-0000-0000-0000-000000000001",
          slug: "cleanroom-recovery-post",
          title: "Cleanroom Recovery Post",
          excerpt: "Summary",
          category: "Engineering",
          tags: ["ResOC"],
          content_markdown: "Paragraph body here.",
          cover_image_url: "/images/blog-1.jpg",
          cover_image_alt: "",
          author_name: "Tejas Pandit",
          author_role: "CEO",
          author_avatar_url: "",
          read_time_minutes: 1,
          layout_template: "editorial",
          show_toc: true,
          is_featured: false,
          allow_index: true,
          seo_title: "",
          seo_description: "",
          status: "published",
          published_at: new Date().toISOString(),
          sort_order: 100,
        }],
        rowCount: 1,
      } as any;
    }
    if (sql.includes("INSERT INTO website_podcasts")) {
      return {
        rows: [{
          id: "00000000-0000-0000-0000-000000000002",
          slug: "ep-04-cleanroom",
          episode_number: "04",
          title: "Cleanroom Ops",
          category: "Agentic AI",
          guest: "Tejas",
          published_label: "December 7, 2026",
          duration_label: "14 min",
          youtube_url: "https://www.youtube.com/watch?v=P8Pb90RkOUY",
          youtube_id: "P8Pb90RkOUY",
          thumbnail_url: "https://i.ytimg.com/vi/P8Pb90RkOUY/hqdefault.jpg",
          description: "Notes",
          show_notes_markdown: "",
          chapters: [],
          is_featured: false,
          status: "published",
          sort_order: 100,
        }],
        rowCount: 1,
      } as any;
    }
    return { rows: [], rowCount: 0 } as any;
  }) as unknown as QueryFn;

  const blogRes = await upsertWebsiteBlog(
    adminUser,
    { title: "Cleanroom Recovery Post", contentMarkdown: "Paragraph body here.", status: "published" },
    mockDb,
  );
  assert.equal(blogRes.status, 201);
  assert.equal((blogRes.body as any).blog.readTimeLabel, "1 min read");

  const podRes = await upsertWebsitePodcast(
    adminUser,
    { title: "Cleanroom Ops", youtubeUrl: "https://youtu.be/P8Pb90RkOUY", status: "published" },
    mockDb,
  );
  assert.equal(podRes.status, 201);

  const pubRes = await getPublicWebsiteData(mockDb, { previewToken: "bad-token" });
  assert.equal(pubRes.status, 200);
  assert.equal((pubRes.body as any).preview, false);

  const mdSample = [
    "3. **Step Three:** Verify <u>cleanroom</u> boot",
    "4. **Step Four:** Certify **trust**",
    "",
    "<img src=\"data:image/webp;base64,AAAA\" alt=\"diagram\" />",
  ].join("\n");
  const parsedDoc = markdownToTipTapDoc(mdSample);
  const roundtrip = tipTapDocToMarkdown(parsedDoc);
  assert.ok(roundtrip.includes("3. "));
  assert.ok(roundtrip.includes("4. "));
  assert.ok(roundtrip.includes("<u>cleanroom</u>"));
  assert.ok(roundtrip.includes("![diagram](data:image/webp;base64,AAAA)"));
  assert.equal(estimateReadTimeMinutes(mdSample), 1);
  assert.equal(deriveExcerptFromMarkdown(mdSample), "3. Step Three: Verify cleanroom boot 4. Step Four: Certify trust");

  const longParagraph =
    "Legacy backup tools solve storage integrity cleanly across cloud snapshots. Cleanroom recovery validation verifies restored workloads are threat-free before production cutover happens across teams.";
  const derived = deriveExcerptFromMarkdown(longParagraph);
  assert.ok(derived.length <= 160);
  assert.equal(derived.endsWith("..."), false);
  assert.equal(getDefaultWebsiteBlogCover("any-slug", 1), "/images/blog/default-cover-2.jpg");
});

test("newsroom CMS validates URLs/publication, persists items cleanly, and enforces delete RBAC", async () => {
  resetWebsiteCmsSeedCacheForTest();
  const memberUser: CurrentUser = {
    oid: "member-1",
    name: "Editor Member",
    email: "editor@meshdefend.ai",
    department: "GTM",
    roles: ["member"],
  };

  const insertedRow = {
    id: "00000000-0000-4000-8000-000000000099",
    slug: "series-a-news-123456",
    kind: "announcement",
    title: "MeshDefend Announces Platform Expansion",
    date_label: "December 2026",
    publication: "MeshDefend",
    summary: "Expanded multi-cloud cleanroom validation.",
    cta_label: "Read announcement",
    url: "/platform/cyber-resilience",
    status: "published",
    sort_order: 10,
  };

  const newsroomDb: QueryFn = (async (sql: string) => {
    if (sql.includes("UPDATE website_layout_settings") || sql.includes("SELECT count")) {
      return { rows: [{ cnt: 1 }], rowCount: 0 } as any;
    }
    if (sql.includes("INSERT INTO website_newsroom_items")) {
      return { rows: [insertedRow], rowCount: 1 } as any;
    }
    if (sql.includes("FROM website_newsroom_items") && sql.includes("SELECT")) {
      return { rows: [insertedRow], rowCount: 1 } as any;
    }
    if (sql.includes("DELETE FROM website_newsroom_items")) {
      return { rows: [{ id: insertedRow.id }], rowCount: 1 } as any;
    }
    return { rows: [], rowCount: 0 } as any;
  }) as unknown as QueryFn;

  const badUrlRes = await upsertWebsiteNewsroomItem(
    adminUser,
    {
      kind: "announcement",
      title: "Bad Link Test",
      url: "javascript:alert(1)",
    },
    newsroomDb,
  );
  assert.equal(badUrlRes.status, 400);

  const missingPubRes = await upsertWebsiteNewsroomItem(
    adminUser,
    {
      kind: "in_the_news",
      title: "Press Coverage Missing Pub",
      url: "https://economictimes.indiatimes.com/example",
    },
    newsroomDb,
  );
  assert.equal(missingPubRes.status, 400);

  const createdRes = await upsertWebsiteNewsroomItem(
    memberUser,
    {
      kind: "announcement",
      title: insertedRow.title,
      dateLabel: insertedRow.date_label,
      summary: insertedRow.summary,
      url: insertedRow.url,
      status: "published",
      sortOrder: 10,
    },
    newsroomDb,
  );
  assert.equal(createdRes.status, 201);
  assert.equal((createdRes.body as any).item.publication, "MeshDefend");

  const listRes = await listAdminWebsiteNewsroomItems(viewerUser, newsroomDb);
  assert.equal(listRes.status, 200);
  assert.equal((listRes.body as any).items.length, 1);

  const pubRes = await getPublicWebsiteData(newsroomDb);
  assert.equal(pubRes.status, 200);
  assert.equal((pubRes.body as any).newsroom.length, 1);

  const deniedDel = await deleteWebsiteNewsroomItem(memberUser, insertedRow.id, newsroomDb);
  assert.equal(deniedDel.status, 403);

  const okDel = await deleteWebsiteNewsroomItem(adminUser, insertedRow.id, newsroomDb);
  assert.equal(okDel.status, 200);
});

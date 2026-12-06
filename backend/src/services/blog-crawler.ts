import { randomUUID } from "node:crypto";
import { isBlockedHostname, isBlockedIp, ssrfSafeHttpsResponse } from "../lib/rfp-ssrf.js";

export type DiscoveredArticle = {
  id: string;
  domain: string;
  canonical_url: string;
  title: string;
  author: string;
  published_at: string;
  summary: string;
  content_markdown: string;
  reading_time_minutes: number;
};

export type CrawlerResult = {
  feedUrl: string | null;
  feedType: "rss" | "atom" | "html_crawl" | "sitemap";
  articles: DiscoveredArticle[];
};

export type CrawlerOptions = {
  maxAgeDays?: number; // Defaults to 95 days (last 3 months)
};

export function validatePublicHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL format.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only secure HTTPS URLs are permitted.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Private, internal, or credentialed URLs are blocked for security.");
  }

  const rawHost = parsed.hostname.toLowerCase();
  const unbracketed = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (
    !unbracketed ||
    isBlockedHostname(unbracketed) ||
    isBlockedIp(unbracketed) === true && /^[0-9a-f:.%]+$/i.test(unbracketed) && (unbracketed.includes(":") || /^\d+\.\d+\.\d+\.\d+$/.test(unbracketed))
  ) {
    throw new Error("Private, internal, or metadata hostnames are strictly blocked for security.");
  }

  if (!unbracketed.includes(".")) {
    throw new Error("Private, internal, or metadata hostnames are strictly blocked for security.");
  }

  return parsed;
}

async function safeCrawlerFetch(
  url: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number },
): Promise<Response> {
  const { response } = await ssrfSafeHttpsResponse(url, {
    headers: opts?.headers,
    timeoutMs: opts?.timeoutMs ?? 8_000,
  });
  return response;
}

function decodeHtmlEntities(input: string): string {
  if (!input) return "";
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "--")
    .replace(/&hellip;/gi, "...")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function htmlToMarkdown(html: string): string {
  if (!html) return "";
  let text = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  text = text.replace(/<h1[^>]*>(.*?)<\/h1>/gi, "\n# $1\n");
  text = text.replace(/<h2[^>]*>(.*?)<\/h2>/gi, "\n## $1\n");
  text = text.replace(/<h3[^>]*>(.*?)<\/h3>/gi, "\n### $1\n");
  text = text.replace(/<p[^>]*>(.*?)<\/p>/gi, "\n$1\n");
  text = text.replace(/<li[^>]*>(.*?)<\/li>/gi, "\n* $1");
  text = text.replace(/<a\s+(?:[^>]*?\s+)?href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "[$2]($1)");
  text = text.replace(/<strong>(.*?)<\/strong>/gi, "**$1**");
  text = text.replace(/<b>(.*?)<\/b>/gi, "**$1**");
  text = text.replace(/<em>(.*?)<\/em>/gi, "*$1*");
  text = text.replace(/<i>(.*?)<\/i>/gi, "*$1*");
  text = text.replace(/<[^>]+>/g, " ");

  text = decodeHtmlEntities(text);

  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1].length > 0))
    .join("\n")
    .trim();
}

function extractTagContent(xml: string, tag: string): string {
  // Matches <tag>content</tag> or <tag ...>content</tag> or <dc:creator>
  const escaped = tag.replace(":", "\\:");
  const cdataRegex = new RegExp(`<${escaped}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${escaped}>`, "i");
  const cdataMatch = xml.match(cdataRegex);
  if (cdataMatch) return cdataMatch[1].trim();

  const standardRegex = new RegExp(`<${escaped}[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i");
  const match = xml.match(standardRegex);
  return match ? match[1].trim() : "";
}

function extractAttribute(xml: string, tag: string, attr: string): string {
  const regex = new RegExp(`<${tag}[^>]*${attr}=["']([^"']*)["'][^>]*>`, "i");
  const match = xml.match(regex);
  return match ? match[1].trim() : "";
}

function parseRssOrAtom(xml: string, domain: string, cutoffMs?: number): DiscoveredArticle[] {
  const articles: DiscoveredArticle[] = [];

  // Check if RSS (<item>) or Atom (<entry>)
  const isRss = xml.includes("<item");
  const itemDelimiter = isRss ? /<item[\s>]/i : /<entry[\s>]/i;
  const closeDelimiter = isRss ? "</item>" : "</entry>";

  const blocks = xml.split(itemDelimiter).slice(1);

  for (const rawBlock of blocks) {
    const block = rawBlock.split(closeDelimiter)[0];
    if (!block) continue;

    const title = decodeHtmlEntities(extractTagContent(block, "title").replace(/<[^>]+>/g, "")).trim();
    let link = extractTagContent(block, "link");
    if (!link && !isRss) {
      link = extractAttribute(block, "link", "href");
    }
    // Clean up CDATA from link if present
    link = link.replace(/<!\[CDATA\[|\]\]>/g, "").trim();

    const author =
      decodeHtmlEntities(
        extractTagContent(block, "dc:creator") ||
        extractTagContent(block, "author") ||
        extractTagContent(block, "name")
      ) ||
      "Engineering Team";

    const pubDateRaw =
      extractTagContent(block, "pubDate") ||
      extractTagContent(block, "published") ||
      extractTagContent(block, "updated") ||
      extractTagContent(block, "dc:date") ||
      new Date().toISOString();

    const dateParsed = new Date(pubDateRaw);
    const pubDateMs = Number.isNaN(dateParsed.getTime()) ? Date.now() : dateParsed.getTime();

    // Strict validation: Reject if older than cutoff window
    if (cutoffMs && pubDateMs < cutoffMs) {
      continue;
    }

    const publishedAt = new Date(pubDateMs).toISOString();

    const contentHtml =
      extractTagContent(block, "content:encoded") ||
      extractTagContent(block, "content") ||
      extractTagContent(block, "description") ||
      extractTagContent(block, "summary");

    const contentMarkdown = htmlToMarkdown(contentHtml) || title;
    const summary = contentMarkdown.split("\n\n")[0]?.slice(0, 300) || title;
    const words = contentMarkdown.split(/\s+/).length;
    const readingTime = Math.max(1, Math.ceil(words / 220));

    if (title && link) {
      articles.push({
        id: `art-${randomUUID()}`,
        domain,
        canonical_url: link,
        title,
        author: author.replace(/<[^>]+>/g, "").trim() || "Engineering Team",
        published_at: publishedAt,
        summary,
        content_markdown: contentMarkdown,
        reading_time_minutes: readingTime,
      });
    }
  }

  return articles;
}

async function scrapeWordPressApi(parsed: URL, domain: string, cutoffMs?: number): Promise<CrawlerResult | null> {
  const origin = parsed.origin;
  const basePath = parsed.pathname.replace(/\/+$/, "");
  const candidates = [
    `${origin}${basePath}/wp-json/wp/v2/posts?per_page=100&_embed=1`,
    `${origin}${basePath}/wp-json/wp/v2/posts?per_page=20&_embed=1`,
    `${origin}/blog/wp-json/wp/v2/posts?per_page=100&_embed=1`,
    `${origin}/blog/wp-json/wp/v2/posts?per_page=20&_embed=1`,
    `${origin}/news/wp-json/wp/v2/posts?per_page=100&_embed=1`,
    `${origin}/insights/wp-json/wp/v2/posts?per_page=100&_embed=1`,
    `${origin}/wp-json/wp/v2/posts?per_page=100&_embed=1`,
    `${origin}/wp-json/wp/v2/posts?per_page=20&_embed=1`,
  ];

  for (const endpoint of candidates) {
    try {
      const articles: DiscoveredArticle[] = [];
      const seenUrls = new Set<string>();

      // Crawl pages until reaching cutoff window
      for (let page = 1; page <= 50; page++) {
        const pagedEndpoint = endpoint.includes("?")
          ? `${endpoint}&page=${page}`
          : `${endpoint}?page=${page}`;

        const res = await safeCrawlerFetch(pagedEndpoint, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
            Accept: "application/json",
          },
          timeoutMs: 8000,
        });

        if (!res.ok) break;
        const posts: any = await res.json();
        if (!Array.isArray(posts) || posts.length === 0) break;

        let addedThisPage = 0;
        let hasRecentOnPage = false;

        for (const post of posts) {
          const canonicalUrl = post.link;
          if (!canonicalUrl || seenUrls.has(canonicalUrl)) continue;
          seenUrls.add(canonicalUrl);

          const postDateMs = post.date_gmt ? new Date(post.date_gmt + "Z").getTime() : new Date(post.date).getTime();
          // Strict validation: Reject if older than cutoff
          if (cutoffMs && postDateMs < cutoffMs) {
            continue;
          }
          hasRecentOnPage = true;

          const title = htmlToMarkdown(post.title?.rendered || "Untitled Article");
          const author = post._embedded?.author?.[0]?.name || "Editorial Team";
          const content = htmlToMarkdown(post.content?.rendered || post.excerpt?.rendered || title);
          const summary =
            htmlToMarkdown(post.excerpt?.rendered || "").slice(0, 300) ||
            content.split("\n\n")[0]?.slice(0, 300) ||
            title;
          const words = content.split(/\s+/).length;

          articles.push({
            id: `art-${randomUUID()}`,
            domain,
            canonical_url: canonicalUrl,
            title,
            author,
            published_at: post.date_gmt ? new Date(post.date_gmt + "Z").toISOString() : new Date(post.date).toISOString(),
            summary,
            content_markdown: content,
            reading_time_minutes: Math.max(1, Math.ceil(words / 220)),
          });
          addedThisPage++;
        }

        // If no recent posts were found on this page, we have passed the cutoff window (since WP orders newest-first)
        if (cutoffMs && !hasRecentOnPage && posts.length > 0) {
          break;
        }

        if (addedThisPage === 0 && (!cutoffMs || posts.length === 0)) break;
      }

      if (articles.length > 0) {
        articles.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
        return {
          feedUrl: endpoint,
          feedType: "rss",
          articles,
        };
      }
    } catch {
      // Continue to next endpoint
    }
  }

  return null;
}

async function scrapePaginatedFeed(
  feedUrl: string,
  initialXml: string,
  domain: string,
  cutoffMs?: number
): Promise<DiscoveredArticle[]> {
  const initialArticles = parseRssOrAtom(initialXml, domain, cutoffMs);
  const allArticles: DiscoveredArticle[] = [...initialArticles];
  const seenUrls = new Set(allArticles.map((a) => a.canonical_url));

  // If initial page returned items, crawl subsequent pages
  if (initialArticles.length > 0) {
    for (let page = 2; page <= 30; page++) {
      const pagedUrls = [
        feedUrl.includes("?") ? `${feedUrl}&paged=${page}` : `${feedUrl.replace(/\/+$/, "")}/?paged=${page}`,
        feedUrl.includes("?") ? `${feedUrl}&page=${page}` : `${feedUrl.replace(/\/+$/, "")}/?page=${page}`,
      ];

      let pageFound = false;
      let hasRecentOnPage = false;
      for (const pagedUrl of pagedUrls) {
        try {
          const res = await safeCrawlerFetch(pagedUrl, {
            headers: {
              "User-Agent": "MeshDefend-GTM-Intelligence/1.0 (+https://meshdefend.com)",
              Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9",
            },
            timeoutMs: 6000,
          });

          if (!res.ok) continue;
          const text = await res.text();
          const pageArticles = parseRssOrAtom(text, domain, cutoffMs);
          if (pageArticles.length === 0) continue;

          let newAdded = 0;
          for (const art of pageArticles) {
            if (!seenUrls.has(art.canonical_url)) {
              seenUrls.add(art.canonical_url);
              allArticles.push(art);
              newAdded++;
              hasRecentOnPage = true;
            }
          }
          if (newAdded > 0) {
            pageFound = true;
            break;
          }
        } catch {}
      }

      if (!pageFound || (cutoffMs && !hasRecentOnPage)) break;
    }
  }

  allArticles.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
  return allArticles;
}

function slugToTitle(rawUrlOrSlug: string): string {
  const segment = rawUrlOrSlug.replace(/\/+$/, "").split("/").pop() || "";
  const cleaned = segment
    .replace(/[-_]+/g, " ")
    .replace(/\b(ai)\b/gi, "AI")
    .replace(/\b(aws)\b/gi, "AWS")
    .replace(/\b(api)\b/gi, "API")
    .replace(/\b(gcp)\b/gi, "GCP")
    .replace(/\b(ciso)\b/gi, "CISO")
    .replace(/\b(cto)\b/gi, "CTO")
    .replace(/\b(ceo)\b/gi, "CEO")
    .replace(/\b(saas)\b/gi, "SaaS")
    .replace(/\b(it)\b/gi, "IT")
    .replace(/\b(bhk)\b/gi, "BHK")
    .replace(/\b(llm)\b/gi, "LLM");
  return cleaned
    .split(" ")
    .map((w) => (w.toUpperCase() === w && w.length <= 4 ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

function extractUrlDateParts(loc: string): { year: number; month: number; day?: number } | null {
  // Match /2026/11/24/ first
  const fullMatch = loc.match(/\/(20\d{2})\/(\d{1,2})\/(\d{1,2})\//);
  if (fullMatch) {
    const year = Number.parseInt(fullMatch[1], 10);
    const month = Number.parseInt(fullMatch[2], 10);
    const day = Number.parseInt(fullMatch[3], 10);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
  }
  // Match /2026/11/ or /26/11/
  const ymMatch = loc.match(/\/(20\d{2}|\d{2})\/(\d{1,2})\//);
  if (ymMatch) {
    let year = Number.parseInt(ymMatch[1], 10);
    if (year < 100) year += 2000;
    const month = Number.parseInt(ymMatch[2], 10);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
      return { year, month };
    }
  }
  return null;
}

export function extractPublishedDateFromHtml(html: string): number | null {
  const tryParse = (raw: string | undefined): number | null => {
    if (!raw) return null;
    const cleaned = raw.trim();
    if (!cleaned || cleaned.length < 6) return null;
    const ms = new Date(cleaned).getTime();
    if (Number.isNaN(ms) || ms <= 0) return null;
    // Reject absurd dates (before 2000 or > 2 days in future)
    if (ms < Date.UTC(2000, 0, 1) || ms > Date.now() + 2 * 86400_000) return null;
    return ms;
  };

  // 1. Meta tags (handle both property/name before content AND content before property/name)
  const metaPatterns = [
    /<meta[^>]+(?:property|name)=["'](?:article:published_time|og:published_time|publish_date|publish-date|pubdate|publication_date|DC\.date\.issued|sailthru\.date|parsely-pub-date|date)["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:article:published_time|og:published_time|publish_date|publish-date|pubdate|publication_date|DC\.date\.issued|sailthru\.date|parsely-pub-date|date)["']/i,
    /<meta[^>]+itemprop=["']datePublished["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']datePublished["']/i,
  ];
  for (const re of metaPatterns) {
    const m = html.match(re);
    const ms = tryParse(m?.[1]);
    if (ms) return ms;
  }

  // 2. JSON-LD datePublished / dateCreated
  const ldMatches = [
    html.match(/"datePublished"\s*:\s*"([^"]+)"/i),
    html.match(/"dateCreated"\s*:\s*"([^"]+)"/i),
  ];
  for (const m of ldMatches) {
    const ms = tryParse(m?.[1]);
    if (ms) return ms;
  }

  // 3. <time datetime="...">
  const timeMatch = html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  const timeMs = tryParse(timeMatch?.[1]);
  if (timeMs) return timeMs;

  // 4. Visible date near top of article/body (strip scripts/styles first so we don't hit JS bundle timestamps)
  const bodyIdx = html.search(/<main\b|<article\b|<body\b/i);
  const slice = (bodyIdx >= 0 ? html.slice(bodyIdx, bodyIdx + 25000) : html.slice(0, 25000))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const textDatePatterns = [
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2},?\s+20\d{2})\b/i,
    /\b(\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?,?\s+20\d{2})\b/i,
  ];
  for (const re of textDatePatterns) {
    const m = slice.match(re);
    const ms = tryParse(m?.[1]);
    if (ms) return ms;
  }

  return null;
}

function cleanArticleTitle(rawTitle: string, domain: string, fallbackUrl: string): string {
  let title = decodeHtmlEntities(rawTitle.replace(/<[^>]+>/g, "")).trim();
  const domainCore = domain.split(".")[0] || "";
  if (domainCore.length >= 2) {
    const suffixRe = new RegExp(`\\s*[\\-\\|]\\s*(?:${domainCore}|Blog|Cyber Resilience|India|USA|US|Global).*$`, "i");
    title = title.replace(suffixRe, "").trim();
  }
  title = title.replace(/\s*\|\s*[^|]{1,35}$/, "").trim();
  return title || slugToTitle(fallbackUrl);
}

function extractArticleBodyMarkdown(
  html: string,
  title: string,
  summary: string,
  domain: string,
  url: string
): { markdown: string; readingTimeMinutes: number } {
  const articleMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);

  let bodyHtml = articleMatch ? articleMatch[1] : "";
  if (bodyHtml) {
    // Strip navigation, headers/footers, sidebars, forms, and inline SVG clutter
    bodyHtml = bodyHtml
      .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, "")
      .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, "")
      .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, "")
      .replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, "")
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "");
  }

  let bodyMd = htmlToMarkdown(bodyHtml);
  // Keep useful article paragraphs (ignore tiny nav remnants if any)
  if (bodyMd && bodyMd.length > 220) {
    const trimmed = bodyMd.slice(0, 25000);
    const words = trimmed.split(/\s+/).length;
    return {
      markdown: `# ${title}\n\n${trimmed}\n\n---\n[Read complete publication on ${domain}](${url})`,
      readingTimeMinutes: Math.max(1, Math.ceil(words / 220)),
    };
  }

  const fallbackMd = htmlToMarkdown(summary) || title;
  const words = fallbackMd.split(/\s+/).length;
  return {
    markdown: `# ${title}\n\n${fallbackMd}\n\n[Read complete publication on ${domain}](${url})`,
    readingTimeMinutes: Math.max(1, Math.ceil(words / 220)),
  };
}

export async function fetchFullArticleContent(url: string, domain: string): Promise<{ content_markdown: string; reading_time_minutes: number } | null> {
  try {
    const res = await safeCrawlerFetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      },
      timeoutMs: 7000,
    });
    if (!res.ok) return null;
    const html = await res.text();
    const titleMatch =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/<title[^>]*>(.*?)<\/title>/i);
    const title = cleanArticleTitle(titleMatch ? titleMatch[1] : slugToTitle(url), domain, url);
    const descMatch =
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
    const summary = decodeHtmlEntities(descMatch ? descMatch[1].trim() : "") || title;
    const body = extractArticleBodyMarkdown(html, title, summary, domain, url);
    return {
      content_markdown: body.markdown,
      reading_time_minutes: body.readingTimeMinutes,
    };
  } catch {
    return null;
  }
}

async function fetchArticleMetadata(
  url: string,
  domain: string,
  dateHint?: number,
  requireDate = false
): Promise<DiscoveredArticle | null> {
  try {
    const res = await safeCrawlerFetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      },
      timeoutMs: 6000,
    });
    if (!res.ok) return null;
    const html = await res.text();

    const titleMatch =
      html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:title["']/i) ||
      html.match(/<title[^>]*>(.*?)<\/title>/i) ||
      html.match(/<h1[^>]*>(.*?)<\/h1>/i);
    const title = cleanArticleTitle(titleMatch ? titleMatch[1] : slugToTitle(url), domain, url);

    const descMatch =
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["']/i) ||
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
    const summary = decodeHtmlEntities(descMatch ? descMatch[1].trim() : "") || title;

    const authorMatch =
      html.match(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']*)["']/i) ||
      html.match(/class=["'][^"']*author[^"']*["'][^>]*>(.*?)<\//i);
    const author = decodeHtmlEntities(authorMatch ? authorMatch[1].replace(/<[^>]+>/g, "").trim() : "") || "Editorial Team";

    const htmlDateMs = extractPublishedDateFromHtml(html);
    const urlParts = extractUrlDateParts(url);

    let resolvedDateMs: number | null = null;
    if (htmlDateMs) {
      // If URL specifies a year/month, make sure HTML date isn't a misleading footer/banner date far outside that month
      if (urlParts) {
        const d = new Date(htmlDateMs);
        if (d.getUTCFullYear() === urlParts.year && d.getUTCMonth() + 1 === urlParts.month) {
          resolvedDateMs = htmlDateMs;
        }
      } else {
        resolvedDateMs = htmlDateMs;
      }
    }

    if (!resolvedDateMs && dateHint && dateHint > 0) {
      resolvedDateMs = dateHint;
    }

    if (!resolvedDateMs && urlParts) {
      resolvedDateMs = Date.UTC(urlParts.year, urlParts.month - 1, urlParts.day ?? 15);
    }

    if (!resolvedDateMs) {
      if (requireDate) {
        // Undated HTML page (likely category, author, or product landing page)
        return null;
      }
      resolvedDateMs = Date.now();
    }

    const publishedAt = new Date(resolvedDateMs).toISOString();
    const extracted = extractArticleBodyMarkdown(html, title, summary, domain, url);

    return {
      id: `art-${randomUUID()}`,
      domain,
      canonical_url: url,
      title,
      author,
      published_at: publishedAt,
      summary,
      content_markdown: extracted.markdown,
      reading_time_minutes: extracted.readingTimeMinutes,
    };
  } catch {
    if (requireDate && (!dateHint || dateHint <= 0)) {
      return null;
    }
    const title = slugToTitle(url);
    const publishedAt = dateHint && dateHint > 0 ? new Date(dateHint).toISOString() : new Date().toISOString();
    return {
      id: `art-${randomUUID()}`,
      domain,
      canonical_url: url,
      title,
      author: "Editorial Team",
      published_at: publishedAt,
      summary: `Discovered blog publication from ${domain}.`,
      content_markdown: `# ${title}\n\n[Read complete publication on ${domain}](${url})`,
      reading_time_minutes: 3,
    };
  }
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

const FOREIGN_LANG_CODES = new Set([
  "fr", "de", "es", "it", "nl", "ja", "ko", "zh", "pt", "ru", "pl", "tr",
  "sv", "da", "fi", "no", "cs", "hu", "ar", "he", "id", "vi", "th", "uk",
]);

function extractPathLocale(pathname: string): string | null {
  const firstSeg = pathname.replace(/^\/+/, "").split("/")[0]?.toLowerCase() || "";
  if (/^[a-z]{2}-[a-z]{2}$/.test(firstSeg)) return firstSeg;
  if (FOREIGN_LANG_CODES.has(firstSeg)) return firstSeg;
  return null;
}

function matchesTargetLocale(candidateUrl: string, parsed: URL): boolean {
  try {
    const url = new URL(candidateUrl);
    const baseLocale = extractPathLocale(parsed.pathname);
    const candLocale = extractPathLocale(url.pathname);
    if (baseLocale) {
      return candLocale === baseLocale;
    }
    if (candLocale && !candLocale.startsWith("en")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isRealArticleUrl(loc: string, parsed: URL): boolean {
  try {
    const url = new URL(loc);
    if (normalizeHost(url.hostname) !== normalizeHost(parsed.hostname)) return false;

    const path = url.pathname.replace(/\/+$/, "");
    const lowerPath = path.toLowerCase();
    const basePath = parsed.pathname.replace(/\/+$/, "").toLowerCase();
    // Reject the blog landing page itself
    if (lowerPath === basePath || lowerPath === "" || lowerPath === "/blog") return false;

    // Reject non-article asset extensions
    if (/\.(?:xml|pdf|jpg|jpeg|png|gif|svg|webp|ico|css|js|json|zip|mp4|mp3)$/i.test(lowerPath)) {
      return false;
    }

    // Reject taxonomy / archive / utility / product / bio pages universally
    const excludedSegments = [
      "/author/", "/authors/", "/category/", "/categories/", "/tag/", "/tags/",
      "/page/", "/topic/", "/topics/", "/archive/", "/archives/", "/feed/",
      "/wp-", "/wp-json/", "/wp-content/", "/wp-admin/",
      "/product/", "/products/", "/customer-interest-area/", "/series/",
      "/collections/", "/solutions/", "/search", "/subscribe",
      "/about/", "/contact/", "/careers/", "/events/", "/webinars/",
      "/podcasts/", "/videos/", "/privacy", "/terms", "/legal",
      "/login", "/signup", "/pricing",
    ];
    if (excludedSegments.some((seg) => lowerPath.includes(seg))) {
      return false;
    }

    const segments = path.split("/").filter(Boolean);
    const last = segments[segments.length - 1] || "";
    const lastClean = last.replace(/\.(html?|php|aspx)$/i, "");
    // If last segment is purely numeric (year/month/day archive e.g. '11', '26', '2026') -> not an article
    if (/^\d+$/.test(lastClean)) return false;
    // Reject locale hub roots like /nl-nl/, /fr-fr/, /en-us/
    if (/^[a-z]{2}-[a-z]{2}$/i.test(lastClean) || FOREIGN_LANG_CODES.has(lastClean.toLowerCase())) {
      return false;
    }
    // Known hub/index page slugs (exact match only)
    const hubSlugs = new Set([
      "blog", "blogs", "posts", "technology", "company", "cloud", "news",
      "insights", "resources", "articles", "press", "media", "events",
      "webinars", "podcasts", "videos", "whitepapers", "case-studies",
      "labs", "research", "engineering", "index", "home", "all",
    ]);
    if (hubSlugs.has(lastClean.toLowerCase())) {
      return false;
    }
    // Very short slugs without hyphens are likely hub/category pages (e.g. "ai", "security")
    if (!lastClean.includes("-") && lastClean.length < 10) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isCandidateBlogUrl(loc: string, parsed: URL): boolean {
  if (!isRealArticleUrl(loc, parsed)) return false;
  if (!matchesTargetLocale(loc, parsed)) return false;
  try {
    const url = new URL(loc);
    const lowerPath = url.pathname.toLowerCase();
    const basePath = parsed.pathname.replace(/\/+$/, "").toLowerCase();

    // If user specified a localized basePath like /en-in/blog or /en-us/blog, stay within that section
    if (extractPathLocale(basePath)) {
      return lowerPath.startsWith(basePath + "/");
    }

    // If user specified a dedicated path (e.g. /blog, /blogs, /labs, /research, /engineering), match it directly
    if (basePath && basePath !== "/" && lowerPath.startsWith(basePath + "/")) {
      return true;
    }

    // If host is a dedicated blog/engineering/news subdomain (e.g. blog.cloudflare.com), accept root-level posts too
    const host = normalizeHost(parsed.hostname);
    if (/^(?:blog|blogs|engineering|news|research)\./i.test(host) || !basePath || basePath === "/") {
      return true;
    }

    // Otherwise check universal blog-section path prefixes
    const blogPathPatterns = ["/blog/", "/blogs/", "/posts/", "/news/", "/insights/", "/article/", "/articles/", "/stories/", "/labs/", "/research/"];
    return blogPathPatterns.some((p) => lowerPath.includes(p));
  } catch {
    return false;
  }
}

export function resolveSitemapDateWindow(loc: string, lastmod: number): { candidateMaxMs: number; dateHintMs: number } {
  const urlParts = extractUrlDateParts(loc);
  if (urlParts) {
    if (urlParts.day) {
      const exactMs = Date.UTC(urlParts.year, urlParts.month - 1, urlParts.day);
      return { candidateMaxMs: exactMs, dateHintMs: exactMs };
    }
    // Check if sitemap lastmod belongs to the EXACT same year+month — if so, it gives us the accurate day!
    if (lastmod > 0 && !Number.isNaN(lastmod)) {
      const lm = new Date(lastmod);
      if (lm.getUTCFullYear() === urlParts.year && lm.getUTCMonth() + 1 === urlParts.month) {
        return { candidateMaxMs: lastmod, dateHintMs: lastmod };
      }
    }
    // For candidate cutoff checks, allow up to the end of that month so late-month boundary posts aren't prematurely dropped
    const endOfMonthMs = Date.UTC(urlParts.year, urlParts.month, 0, 23, 59, 59);
    const midMonthMs = Date.UTC(urlParts.year, urlParts.month - 1, 15);
    return { candidateMaxMs: endOfMonthMs, dateHintMs: midMonthMs };
  }

  if (lastmod > 0 && !Number.isNaN(lastmod)) {
    return { candidateMaxMs: lastmod, dateHintMs: lastmod };
  }
  return { candidateMaxMs: -1, dateHintMs: -1 };
}

type SitemapEntry = { loc: string; lastmod: number; dateHintMs: number };

async function fetchRobotsSitemaps(origin: string, basePath: string): Promise<string[]> {
  try {
    const res = await safeCrawlerFetch(`${origin}/robots.txt`, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
      timeoutMs: 4000,
    });
    if (!res.ok) return [];
    const txt = await res.text();
    const localePrefixMatch = basePath.match(/^\/([a-z]{2}(?:-[a-z]{2})?)\//i);
    const targetLocale = localePrefixMatch ? localePrefixMatch[1].toLowerCase() : null;

    const results: string[] = [];
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*Sitemap:\s*(https?:\/\/\S+)/i);
      if (!m) continue;
      const smUrl = m[1].trim();
      try {
        const smParsed = new URL(smUrl);
        if (normalizeHost(smParsed.hostname) !== normalizeHost(new URL(origin).hostname)) continue;
        // Skip clearly non-target foreign language sitemaps (e.g. /de.sitemap.xml, /ja/sitemap.xml)
        const smLower = smParsed.pathname.toLowerCase();
        const isLocaleSitemap = /^\/([a-z]{2}(?:[_-][a-z]{2})?)[./]sitemap/i.exec(smLower);
        if (isLocaleSitemap) {
          const smLocale = isLocaleSitemap[1].replace("_", "-");
          if (targetLocale ? smLocale !== targetLocale : !smLocale.startsWith("en")) {
            continue;
          }
        }
        results.push(smUrl);
      } catch {}
    }
    return results;
  } catch {
    return [];
  }
}

async function scrapeSitemapArticles(
  parsed: URL,
  domain: string,
  cutoffMs: number,
  maxArticles = 2500
): Promise<CrawlerResult | null> {
  const origin = parsed.origin;
  const basePath = parsed.pathname.replace(/\/+$/, "");

  const robotsSitemaps = await fetchRobotsSitemaps(origin, basePath);
  const sitemapCandidates = Array.from(
    new Set([
      ...robotsSitemaps,
      `${origin}/sitemap.xml`,
      `${origin}/sitemap_index.xml`,
      `${origin}/wp-sitemap.xml`,
      `${origin}${basePath}/sitemap.xml`,
      `${origin}${basePath}/post-sitemap.xml`,
      `${origin}/post-sitemap.xml`,
      `${origin}/blog-sitemap.xml`,
    ])
  );

  // Collect candidate blog URLs from sitemaps
  let candidateItems: SitemapEntry[] = [];
  let sitemapSourceUrl: string | null = null;

  const collectUrlBlocks = (xml: string) => {
    const blocks = xml.split(/<url[\s>]/i).slice(1);
    for (const raw of blocks) {
      const b = raw.split("</url>")[0];
      const locMatch = b.match(/<loc>(.*?)<\/loc>/i);
      if (!locMatch) continue;
      const loc = locMatch[1].trim();
      if (isCandidateBlogUrl(loc, parsed)) {
        const lmMatch = b.match(/<lastmod>(.*?)<\/lastmod>/i);
        const rawLastmod = lmMatch ? new Date(lmMatch[1].trim()).getTime() : 0;
        const lastmod = Number.isNaN(rawLastmod) ? 0 : rawLastmod;
        const { candidateMaxMs, dateHintMs } = resolveSitemapDateWindow(loc, lastmod);
        if (candidateMaxMs > 0 && candidateMaxMs >= cutoffMs) {
          candidateItems.push({ loc, lastmod, dateHintMs });
        }
      }
    }
  };

  for (const smUrl of sitemapCandidates) {
    try {
      const res = await safeCrawlerFetch(smUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        },
        timeoutMs: 8000,
      });
      if (!res.ok) continue;
      const text = await res.text();

      if (text.includes("<sitemap>") || text.includes("<sitemapindex")) {
        const allChildLocs = (text.match(/<loc>(.*?)<\/loc>/gi) || [])
          .map((l) => l.replace(/<\/?loc>/g, "").trim())
          .filter((l) => l.endsWith(".xml") || l.includes("sitemap"));

        const blogChildren = allChildLocs.filter((l) =>
          l.includes("post") || l.includes("blog") || l.includes("article") ||
          l.includes("news") || l.includes("insight") || l.includes("press")
        );
        const otherChildren = allChildLocs.filter((l) => !blogChildren.includes(l));
        const sitemapsToVisit = [...blogChildren.slice(0, 25), ...otherChildren.slice(0, 10)];

        for (let i = 0; i < sitemapsToVisit.length; i += 5) {
          const batch = sitemapsToVisit.slice(i, i + 5);
          await Promise.all(
            batch.map(async (childUrl) => {
              try {
                const childRes = await safeCrawlerFetch(childUrl, {
                  headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36" },
                  timeoutMs: 8000,
                });
                if (childRes.ok) collectUrlBlocks(await childRes.text());
              } catch {}
            })
          );
        }
      } else {
        collectUrlBlocks(text);
      }

      if (candidateItems.length > 0) {
        sitemapSourceUrl = smUrl;
        break;
      }
    } catch {}
  }

  // Deduplicate
  const seen = new Set<string>();
  const uniqueItems = candidateItems.filter((i) => {
    if (seen.has(i.loc)) return false;
    seen.add(i.loc);
    return true;
  });

  if (uniqueItems.length === 0) return null;

  uniqueItems.sort((a, b) => b.dateHintMs - a.dateHintMs);

  // Fetch rich metadata & real publish dates from HTML; let filterAndFinalize enforce exact cutoff
  const CONCURRENCY = 15;
  const itemsToProcess = uniqueItems.slice(0, maxArticles);
  const articles: DiscoveredArticle[] = [];

  for (let i = 0; i < itemsToProcess.length; i += CONCURRENCY) {
    const batch = itemsToProcess.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map((item) => fetchArticleMetadata(item.loc, domain, item.dateHintMs, false))
    );
    for (const art of results) {
      if (art) {
        const artDate = new Date(art.published_at).getTime();
        if (!Number.isNaN(artDate) && artDate >= cutoffMs) {
          articles.push(art);
        }
      }
    }
  }

  if (articles.length > 0) {
    articles.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
    return {
      feedUrl: sitemapSourceUrl,
      feedType: "sitemap" as any,
      articles,
    };
  }

  return null;
}

function filterAndFinalize(result: CrawlerResult, cutoffMs: number): CrawlerResult {
  const filtered = result.articles.filter((a) => {
    const t = new Date(a.published_at).getTime();
    return !Number.isNaN(t) && t >= cutoffMs;
  });
  filtered.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
  return {
    ...result,
    articles: filtered,
  };
}

function canonicalKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    return u.toString();
  } catch {
    return rawUrl.trim().replace(/\/+$/, "");
  }
}

function extractCandidateLinksFromHtml(
  html: string,
  parsed: URL,
  origin: string,
  seenCanonical: Set<string>,
  targetSet: Set<string>
): number {
  const before = targetSet.size;
  const hrefRegex = /href=["']([^"'#]+)(?:#[^"']*)?["']/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRegex.exec(html)) !== null) {
    let raw = match[1].trim();
    if (!raw || raw.startsWith("mailto:") || raw.startsWith("tel:") || raw.startsWith("javascript:")) continue;
    try {
      const resolved = new URL(raw, origin + (parsed.pathname.endsWith("/") ? parsed.pathname : parsed.pathname + "/"));
      resolved.hash = "";
      resolved.search = ""; // Strip tracking query params from article URLs
      const candidate = resolved.toString();
      const key = canonicalKey(candidate);
      if (isCandidateBlogUrl(candidate, parsed) && !seenCanonical.has(key) && !targetSet.has(candidate)) {
        targetSet.add(candidate);
      }
    } catch {}
  }
  return targetSet.size - before;
}

export async function discoverAndExtractBlog(
  websiteUrl: string,
  options: CrawlerOptions = {}
): Promise<CrawlerResult> {
  const maxAgeDays = options.maxAgeDays ?? 95; // Default: strictly last 3 months (~95 days)
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;

  const parsed = validatePublicHttpsUrl(websiteUrl);
  const domain = parsed.hostname.replace(/^www\./, "");
  const origin = parsed.origin;
  const basePath = parsed.pathname.replace(/\/+$/, "");

  // MERGE STRATEGY: Try ALL discovery methods and combine results for maximum completeness
  const allArticles = new Map<string, DiscoveredArticle>();
  const seenKeys = new Set<string>();
  let bestFeedUrl: string | null = null;
  let bestFeedType: "rss" | "atom" | "html_crawl" | "sitemap" = "html_crawl";

  const mergeArticles = (
    articles: DiscoveredArticle[],
    feedUrl: string | null,
    feedType: "rss" | "atom" | "html_crawl" | "sitemap"
  ) => {
    let added = 0;
    for (const art of articles) {
      if (!matchesTargetLocale(art.canonical_url, parsed)) continue;
      if (!isRealArticleUrl(art.canonical_url, parsed)) continue;
      const key = canonicalKey(art.canonical_url);
      const existing = allArticles.get(key);
      if (!existing) {
        allArticles.set(key, art);
        seenKeys.add(key);
        added++;
      } else if (art.content_markdown.length > existing.content_markdown.length) {
        allArticles.set(key, art);
      }
    }
    if (added > 0 && (!bestFeedUrl || feedType === "rss" || feedType === "atom")) {
      bestFeedUrl = feedUrl;
      bestFeedType = feedType;
    }
  };

  // 1. WordPress REST API (gives articles with full bodies)
  try {
    const wpResult = await scrapeWordPressApi(parsed, domain, cutoffMs);
    if (wpResult && wpResult.articles.length > 0) {
      const filtered = filterAndFinalize(wpResult, cutoffMs);
      mergeArticles(filtered.articles, filtered.feedUrl, "rss");
    }
  } catch {}

  // 2. RSS/Atom feeds with pagination (also inspect landing HTML <link rel="alternate"> if needed)
  let cachedLandingHtml: string | null = null;
  const feedCandidates = [
    `${origin}${basePath}/feed`,
    `${origin}${basePath}/feed/`,
    `${origin}${basePath}/rss.xml`,
    `${origin}${basePath}/feed.xml`,
    `${origin}${basePath}/atom.xml`,
    `${origin}/feed`,
    `${origin}/feed/`,
    `${origin}/rss.xml`,
    `${origin}/blog/feed`,
    `${origin}/blog/feed/`,
    `${origin}/blog/rss.xml`,
    `${origin}/blogs/feed`,
    `${origin}/blogs/feed/`,
  ];

  // Try landing page <link rel="alternate"> too if it exposes a custom feed path
  try {
    const landingRes = await safeCrawlerFetch(parsed.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
      },
      timeoutMs: 8000,
    });
    if (landingRes.ok) {
      cachedLandingHtml = await landingRes.text();
      const altRegex = /<link[^>]+type=["']application\/(?:rss\+xml|atom\+xml)["'][^>]+href=["']([^"']+)["']|<link[^>]+href=["']([^"']+)["'][^>]+type=["']application\/(?:rss\+xml|atom\+xml)["']/gi;
      let m: RegExpExecArray | null;
      while ((m = altRegex.exec(cachedLandingHtml)) !== null) {
        const href = m[1] || m[2];
        if (href) {
          try {
            const absFeed = new URL(href, origin).toString();
            if (!feedCandidates.includes(absFeed)) feedCandidates.unshift(absFeed);
          } catch {}
        }
      }
    }
  } catch {}

  for (const candidate of feedCandidates) {
    try {
      const res = await safeCrawlerFetch(candidate, {
        headers: {
          "User-Agent": "MeshDefend-GTM-Intelligence/1.0 (+https://meshdefend.com)",
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9",
        },
        timeoutMs: 6000,
      });

      if (res.ok) {
        const text = await res.text();
        if (text.includes("<rss") || text.includes("<feed") || text.includes("<channel")) {
          const articles = await scrapePaginatedFeed(candidate, text, domain, cutoffMs);
          if (articles.length > 0) {
            const feedType = text.includes("<feed") ? ("atom" as const) : ("rss" as const);
            mergeArticles(
              filterAndFinalize({ feedUrl: candidate, feedType, articles }, cutoffMs).articles,
              candidate,
              feedType
            );
            break;
          }
        }
      }
    } catch {}
  }

  // 3. XML Sitemap discovery (robots.txt + standard sitemap paths) — ALWAYS try
  try {
    const sitemapResult = await scrapeSitemapArticles(parsed, domain, cutoffMs);
    if (sitemapResult && sitemapResult.articles.length > 0) {
      const filtered = filterAndFinalize(sitemapResult, cutoffMs);
      mergeArticles(filtered.articles, filtered.feedUrl, "sitemap");
    }
  } catch {}

  // 4. Universal HTML listing & pagination extraction — supplements sites with small/capped RSS or missing sitemaps
  if (allArticles.size < 50 && cachedLandingHtml) {
    try {
      const foundLinks = new Set<string>();
      extractCandidateLinksFromHtml(cachedLandingHtml, parsed, origin, seenKeys, foundLinks);

      // Follow rel="next" or paginated listing pages (/page/2, ?page=2, ?paged=2)
      const visitedPages = new Set<string>([canonicalKey(parsed.toString())]);
      let nextRelMatch = cachedLandingHtml.match(/<link[^>]+rel=["']next["'][^>]+href=["']([^"']+)["']/i)
        || cachedLandingHtml.match(/<a[^>]+rel=["']next["'][^>]+href=["']([^"']+)["']/i);
      let nextUrl: string | null = nextRelMatch?.[1] ? new URL(nextRelMatch[1], origin).toString() : null;

      if (nextUrl) {
        for (let hop = 0; hop < 8 && foundLinks.size < 250 && nextUrl; hop++) {
          const nextKey = canonicalKey(nextUrl);
          if (visitedPages.has(nextKey)) break;
          visitedPages.add(nextKey);
          try {
            const pgRes: Response = await safeCrawlerFetch(nextUrl, {
              headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36" },
              timeoutMs: 5000,
            });
            if (!pgRes.ok) break;
            const pgHtml: string = await pgRes.text();
            const addedLinks = extractCandidateLinksFromHtml(pgHtml, parsed, origin, seenKeys, foundLinks);
            if (addedLinks === 0) break;
            const m: RegExpMatchArray | null = pgHtml.match(/<link[^>]+rel=["']next["'][^>]+href=["']([^"']+)["']/i)
              || pgHtml.match(/<a[^>]+rel=["']next["'][^>]+href=["']([^"']+)["']/i);
            nextUrl = m?.[1] ? new URL(m[1], origin).toString() : null;
          } catch {
            break;
          }
        }
      } else {
        // Probe common pagination patterns (?page=2, /page/2, ?paged=2); detect which pattern works and stop if 0 new links
        const cleanBase = parsed.toString().replace(/\/+$/, "");
        let workingPattern: ((pg: number) => string) | null = null;
        const patterns: Array<(pg: number) => string> = [
          (pg) => `${cleanBase}/page/${pg}`,
          (pg) => `${cleanBase}?page=${pg}`,
          (pg) => `${cleanBase}?paged=${pg}`,
        ];

        for (let pg = 2; pg <= 8 && foundLinks.size < 250; pg++) {
          const candidatesToTry = workingPattern ? [workingPattern(pg)] : patterns.map((fn) => fn(pg));
          let addedThisPage = 0;
          for (let idx = 0; idx < candidatesToTry.length; idx++) {
            const pageUrl = candidatesToTry[idx];
            try {
              const pgRes = await safeCrawlerFetch(pageUrl, {
                headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36" },
                timeoutMs: 5000,
              });
              if (!pgRes.ok) continue;
              const pgHtml = await pgRes.text();
              const added = extractCandidateLinksFromHtml(pgHtml, parsed, origin, seenKeys, foundLinks);
              if (added > 0) {
                addedThisPage += added;
                if (!workingPattern) workingPattern = patterns[idx];
                break;
              }
            } catch {}
          }
          if (addedThisPage === 0) break;
        }
      }

      if (foundLinks.size > 0) {
        const CONCURRENCY = 15;
        const links = Array.from(foundLinks).slice(0, 250);
        const htmlArticles: DiscoveredArticle[] = [];

        for (let i = 0; i < links.length; i += CONCURRENCY) {
          const batch = links.slice(i, i + CONCURRENCY);
          // requireDate = true guarantees undated category/author/product pages are rejected
          const results = await Promise.all(
            batch.map((link) => fetchArticleMetadata(link, domain, undefined, true))
          );
          for (const art of results) {
            if (art) {
              const artDate = new Date(art.published_at).getTime();
              if (!Number.isNaN(artDate) && artDate >= cutoffMs) {
                htmlArticles.push(art);
              }
            }
          }
        }

        if (htmlArticles.length > 0) {
          mergeArticles(htmlArticles, null, "html_crawl");
        }
      }
    } catch {}
  }

  // Final result: merge all discovered articles
  if (allArticles.size > 0) {
    const finalArticles = Array.from(allArticles.values());
    finalArticles.sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime());
    return {
      feedUrl: bestFeedUrl,
      feedType: bestFeedType,
      articles: finalArticles,
    };
  }

  // Nothing found at all
  return {
    feedUrl: null,
    feedType: "html_crawl",
    articles: [],
  };
}

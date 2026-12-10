export type WebsitePublishStatus = "draft" | "published" | "archived";
export type WebsiteBlogLayoutTemplate = "editorial" | "split-hero" | "with-toc";
export type WebsiteNewsroomKind = "announcement" | "in_the_news";

export const DEFAULT_WEBSITE_BLOG_COVERS = [
  "/images/blog/default-cover-1.jpg",
  "/images/blog/default-cover-2.jpg",
  "/images/blog/default-cover-3.jpg",
] as const;

/** Picks the deterministic fallback cover art matching md-website-main's BlogShared helper. */
export function getDefaultWebsiteBlogCover(slugOrId: string, index = -1): string {
  if (index >= 0) {
    return DEFAULT_WEBSITE_BLOG_COVERS[index % DEFAULT_WEBSITE_BLOG_COVERS.length]!;
  }
  const key = slugOrId.trim();
  if (!key) {
    return DEFAULT_WEBSITE_BLOG_COVERS[0];
  }
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return DEFAULT_WEBSITE_BLOG_COVERS[hash % DEFAULT_WEBSITE_BLOG_COVERS.length]!;
}
export type WebsiteHomeSectionId =
  | "hero"
  | "pain"
  | "solution"
  | "agentMesh"
  | "impact"
  | "resourcesShowcase"
  | "audience"
  | "cta";

export type WebsiteResourceNavItem = {
  id: string;
  label: string;
  desc: string;
  href: string;
  visible: boolean;
  sortOrder: number;
};

export type WebsiteChromeConfig = {
  brandName: string;
  announcementEnabled: boolean;
  announcementText: string;
  announcementCtaLabel: string;
  announcementCtaHref: string;
  showResourcesNav: boolean;
  resourcesNavLabel: string;
  resourcesItems: WebsiteResourceNavItem[];
  primaryCtaLabel: string;
  primaryCtaMode: "cal" | "link";
  primaryCtaHref: string;
  footerShowNewsletter: boolean;
  footerShowNavColumns: boolean;
  footerResourcesHeading: string;
  footerCompanyHeading: string;
  footerTagline: string;
  footerEmail: string;
};

export type WebsiteHomeSectionConfig = {
  id: WebsiteHomeSectionId;
  label: string;
  visible: boolean;
  order: number;
};

export type WebsiteResourcesShowcaseConfig = {
  eyebrow: string;
  heading: string;
  subtitle: string;
  showLatestBlog: boolean;
  showLatestPodcast: boolean;
  maxBlogs: number;
  maxPodcasts: number;
};

export type WebsiteHeroOverrides = {
  eyebrow: string;
  headline: string;
  subheading: string;
  primaryCtaLabel: string;
  secondaryCtaLabel: string;
};

export type WebsiteCtaOverrides = {
  eyebrow: string;
  heading: string;
  body: string;
  primaryLabel: string;
  secondaryLabel: string;
};

export type WebsiteHomeLayoutConfig = {
  sections: WebsiteHomeSectionConfig[];
  resourcesShowcase: WebsiteResourcesShowcaseConfig;
  heroOverrides: WebsiteHeroOverrides;
  ctaOverrides: WebsiteCtaOverrides;
};

export type WebsiteBlogLayoutConfig = {
  showHero: boolean;
  eyebrow: string;
  title: string;
  deck: string;
  showCategoryFilter: boolean;
  showFeaturedSpotlight: boolean;
  gridColumns: 1 | 2 | 3;
  defaultArticleTemplate: WebsiteBlogLayoutTemplate;
  showRelatedPosts: boolean;
  showNewsletterBanner: boolean;
};

export type WebsitePodcastLayoutConfig = {
  showHero: boolean;
  eyebrow: string;
  title: string;
  subtitle: string;
  showFeaturedCard: boolean;
  showSidebar: boolean;
  showHostCard: boolean;
  hostName: string;
  hostRole: string;
  hostBio: string;
  editorialEmail: string;
  showHighlightsGrid: boolean;
  playerMode: "modal" | "inline";
  episodesPerPage: number;
};

export type WebsiteThemeConfig = {
  defaultTheme: "light" | "dark";
  allowThemeToggle: boolean;
};

export type WebsiteLayoutConfig = {
  chrome: WebsiteChromeConfig;
  home: WebsiteHomeLayoutConfig;
  blogLayout: WebsiteBlogLayoutConfig;
  podcastLayout: WebsitePodcastLayoutConfig;
  theme: WebsiteThemeConfig;
};

export type WebsiteBlogPost = {
  id: string;
  sourceDraftId: string | null;
  slug: string;
  title: string;
  excerpt: string;
  category: string;
  tags: string[];
  contentMarkdown: string;
  coverImageUrl: string;
  coverImageAlt: string;
  authorName: string;
  authorRole: string;
  authorAvatarUrl: string;
  readTimeMinutes: number;
  readTimeLabel?: string;
  layoutTemplate: WebsiteBlogLayoutTemplate;
  showToc: boolean;
  isFeatured: boolean;
  allowIndex: boolean;
  seoTitle: string;
  seoDescription: string;
  status: WebsitePublishStatus;
  publishedAt: string | null;
  publishedLabel?: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type WebsitePodcastChapter = {
  timeLabel: string;
  seconds: number;
  title: string;
};

export type WebsitePodcastEpisode = {
  id: string;
  slug: string;
  episodeNumber: string;
  title: string;
  category: string;
  guest: string;
  publishedLabel: string;
  publishedAt: string | null;
  durationLabel: string;
  youtubeUrl: string;
  youtubeId: string;
  thumbnailUrl: string;
  description: string;
  showNotesMarkdown: string;
  chapters: WebsitePodcastChapter[];
  isFeatured: boolean;
  status: WebsitePublishStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type WebsiteNewsroomItem = {
  id: string;
  slug: string;
  kind: WebsiteNewsroomKind;
  title: string;
  dateLabel: string;
  publication: string;
  summary: string;
  ctaLabel: string;
  url: string;
  status: WebsitePublishStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type WebsiteLayoutRevision = {
  id: string;
  version: number;
  config: WebsiteLayoutConfig;
  note: string;
  publishedByOid: string;
  createdAt: string;
};

export const DEFAULT_WEBSITE_LAYOUT_CONFIG: WebsiteLayoutConfig = {
  chrome: {
    brandName: "MeshDefend",
    announcementEnabled: false,
    announcementText: "",
    announcementCtaLabel: "",
    announcementCtaHref: "",
    showResourcesNav: true,
    resourcesNavLabel: "Resources",
    resourcesItems: [
      {
        id: "blog",
        label: "Engineering Blog",
        desc: "Technical deep dives, post-mortems & systems architecture",
        href: "/resources/blog",
        visible: true,
        sortOrder: 10,
      },
      {
        id: "podcast",
        label: "WTR : What The Resilience - Podcast",
        desc: "Conversations with infrastructure architects & operators",
        href: "/resources/podcast",
        visible: true,
        sortOrder: 20,
      },
      {
        id: "newsletter",
        label: "WTR : What The Resilience - Newsletter",
        desc: "Bi-weekly executive briefings on autonomous cyber recovery",
        href: "/#newsletter",
        visible: true,
        sortOrder: 30,
      },
      {
        id: "faq",
        label: "Technical FAQ",
        desc: "Architecture, integration security & deployment answers",
        href: "/resources/faq",
        visible: true,
        sortOrder: 40,
      },
    ],
    primaryCtaLabel: "Book a demo",
    primaryCtaMode: "cal",
    primaryCtaHref: "/company/contact?intent=demo",
    footerShowNewsletter: true,
    footerShowNavColumns: true,
    footerResourcesHeading: "Resources",
    footerCompanyHeading: "Company",
    footerTagline: "Business Recovery Readiness. Autonomous Resilience.",
    footerEmail: "hello@meshdefend.ai",
  },
  home: {
    sections: [
      { id: "hero", label: "Hero Stage", visible: true, order: 10 },
      { id: "pain", label: "The Reality (Pain Section)", visible: true, order: 20 },
      { id: "solution", label: "Platform Capabilities (Solution)", visible: true, order: 30 },
      { id: "agentMesh", label: "Agent Mesh Engine", visible: false, order: 40 },
      { id: "impact", label: "Impact & Outcomes", visible: true, order: 50 },
      { id: "resourcesShowcase", label: "Resources Showcase (Blog & Podcast)", visible: true, order: 60 },
      { id: "audience", label: "Built For (Audience)", visible: true, order: 70 },
      { id: "cta", label: "Final CTA", visible: true, order: 80 },
    ],
    resourcesShowcase: {
      eyebrow: "Resources",
      heading: "Engineering blogs and practitioner conversations.",
      subtitle:
        "Technical perspectives on multi-vendor recovery readiness alongside candid conversations with enterprise infrastructure leaders.",
      showLatestBlog: true,
      showLatestPodcast: true,
      maxBlogs: 2,
      maxPodcasts: 1,
    },
    heroOverrides: {
      eyebrow: "",
      headline: "",
      subheading: "",
      primaryCtaLabel: "",
      secondaryCtaLabel: "",
    },
    ctaOverrides: {
      eyebrow: "",
      heading: "",
      body: "",
      primaryLabel: "",
      secondaryLabel: "",
    },
  },
  blogLayout: {
    showHero: true,
    eyebrow: "Engineering Blog",
    title: "Engineering insights on recovery, runbooks, and resilience.",
    deck: "Technical perspectives on multi-cloud recovery posture, air-gapped operations, and autonomous resilience built for enterprise infrastructure teams.",
    showCategoryFilter: true,
    showFeaturedSpotlight: false,
    gridColumns: 3,
    defaultArticleTemplate: "editorial",
    showRelatedPosts: true,
    showNewsletterBanner: true,
  },
  podcastLayout: {
    showHero: true,
    eyebrow: "Resources · WTR : What The Resilience",
    title: "WTR : What The Resilience",
    subtitle:
      "Engineering conversations on heterogeneous storage estates, automated recovery validation, and eliminating silent backup failures across enterprise infrastructure.",
    showFeaturedCard: true,
    showSidebar: true,
    showHostCard: true,
    hostName: "Tejas Pandit",
    hostRole: "Co-Founder & CEO, MeshDefend",
    hostBio:
      "Former storage systems engineer at Dell Technologies. Focuses on autonomous recovery orchestration, immutable validation, and multi-vendor resilience telemetry.",
    editorialEmail: "hello@meshdefend.ai",
    showHighlightsGrid: true,
    playerMode: "modal",
    episodesPerPage: 5,
  },
  theme: {
    defaultTheme: "light",
    allowThemeToggle: false,
  },
};

export const DEFAULT_SEED_BLOGS: Array<Omit<WebsiteBlogPost, "id" | "createdAt" | "updatedAt">> = [
  {
    sourceDraftId: null,
    slug: "rto-vs-reality-why-immutable-backups-arent-enough",
    title: "RTO vs. Reality: Why Immutable Backups Aren't Enough",
    excerpt:
      "A successful backup does not equal a successful recovery. We explore the critical gap between storage integrity and actual application readiness in modern hybrid environments.",
    category: "Cyber Resilience",
    tags: ["Cyber Resilience", "RTO", "Immutability"],
    contentMarkdown: [
      "Every morning, enterprise infrastructure teams review their backup dashboards. Green lights flash across Commvault, Veeam, and Rubrik consoles: 100% job completion. Storage immutability policies are locked. Snapshots are cryptographically sealed in S3 Object Lock or Dell DataDomain Retention Lock.",
      "",
      "Yet when enterprise recovery exercises are executed—or worse, when active ransomware strikes—the average enterprise takes between 3 to 14 days to fully restore core production applications. How does a 100% successful backup estate yield a multi-day recovery catastrophe?",
      "",
      "The answer lies in the fundamental distinction between storage integrity and operational recoverability. A backup job verifies only that bits were copied from point A to point B without transport error. It does not verify that database transaction logs match the application state checkpoint, that encryption keys are available in an isolated recovery enclave, or that IAM service accounts can mount the reconstituted volumes.",
      "",
      "To achieve genuine cyber resilience, enterprises must move beyond passive storage metrics. Recoverability must be continuously proven through automated cleanroom validation, dependency mapping across multi-vendor fabrics, and real-time posture drift detection.",
    ].join("\n"),
    coverImageUrl: "",
    coverImageAlt: "RTO vs Reality architectural illustration",
    authorName: "Tejas Pandit",
    authorRole: "Co-Founder & CEO",
    authorAvatarUrl: "/images/author-tejas.jpg",
    readTimeMinutes: 6,
    layoutTemplate: "editorial",
    showToc: false,
    isFeatured: true,
    allowIndex: true,
    seoTitle: "",
    seoDescription: "",
    status: "published",
    publishedAt: "2026-10-12T00:00:00.000Z",
    sortOrder: 10,
  },
  {
    sourceDraftId: null,
    slug: "agentic-operations-end-of-manual-runbooks",
    title: "Agentic Operations: The End of Manual Runbooks",
    excerpt:
      "How Human-in-the-Loop (HITL) agentic workflows are replacing static recovery runbooks to reduce MTTR by up to 80%.",
    category: "Engineering",
    tags: ["Engineering", "Agent Mesh", "HITL"],
    contentMarkdown: [
      "When a critical storage node fails or an incident strikes at 2:00 AM, the standard operating procedure at most Global 2000 enterprises is startlingly manual: engineers page on-call architects, locate a 60-page PDF runbook written nine months ago, and manually issue CLI commands across heterogeneous consoles.",
      "",
      "By the time the initial diagnostic triage is completed, hours have elapsed. If a junior engineer enters an incorrect syntax or misidentifies a volume snapshot dependency, the incident duration triples.",
      "",
      "Agent Mesh™ replaces static documentation with deterministic, Human-in-the-Loop agentic coordination. Specialized operational agents continuously monitor recovery readiness, correlate multi-vendor topology, and synthesize precision remediation plans in seconds.",
      "",
      "Crucially, the platform operates on an explicit boundary model: read-only telemetry analysis is completely autonomous, while state-altering infrastructure actions require one-click cryptographic authorization from human operators.",
    ].join("\n"),
    coverImageUrl: "",
    coverImageAlt: "Agentic Operations runbook automation",
    authorName: "Ravi Chitloor",
    authorRole: "Co-Founder & CTO",
    authorAvatarUrl: "/images/author-ravi.jpg",
    readTimeMinutes: 8,
    layoutTemplate: "editorial",
    showToc: false,
    isFeatured: false,
    allowIndex: true,
    seoTitle: "",
    seoDescription: "",
    status: "published",
    publishedAt: "2026-09-28T00:00:00.000Z",
    sortOrder: 20,
  },
  {
    sourceDraftId: null,
    slug: "air-gapped-telemetry-secure-recovery-patterns",
    title: "Air-Gapped Telemetry: Secure Recovery Patterns",
    excerpt:
      "Maintaining continuous operational visibility and cryptographic verification without breaching physical network perimeters.",
    category: "Architecture",
    tags: ["Architecture", "Air-Gap", "Telemetry"],
    contentMarkdown: [
      "The fundamental paradox of cyber recovery is that the more isolated and secure a backup vault is, the harder it is to monitor its operational health. Traditional monitoring agents require bi-directional network connectivity—which compromises the air-gap perimeter and creates an ingress vector for attackers.",
      "",
      "MeshDefend resolves this architectural challenge through an optical unidirectional diode pattern and local edge telemetry synthesizers.",
      "",
      "In air-gapped enclave mode, zero telemetry ever leaves the customer's security boundary. All metric correlation, posture scoring, and anomaly detection execute locally using containerized quantized models running on customer hardware.",
      "",
      "The result is verifiable operational visibility across isolated recovery vaults without introducing a single inbound listening port or outbound internet connection.",
    ].join("\n"),
    coverImageUrl: "",
    coverImageAlt: "Air-gapped telemetry overview",
    authorName: "MeshDefend Engineering",
    authorRole: "Systems Architecture",
    authorAvatarUrl: "",
    readTimeMinutes: 5,
    layoutTemplate: "editorial",
    showToc: false,
    isFeatured: false,
    allowIndex: true,
    seoTitle: "",
    seoDescription: "",
    status: "published",
    publishedAt: "2026-09-15T00:00:00.000Z",
    sortOrder: 30,
  },
  {
    sourceDraftId: null,
    slug: "silent-recovery-failures-false-green-epidemic",
    title: "Silent Recovery Failures: Eliminating False Greens in Backup Estates",
    excerpt:
      "Why 68% of enterprise backup estates pass daily morning checks while harboring broken mounts, missing encryption keys, and corrupted transaction logs.",
    category: "Cyber Resilience",
    tags: ["Cyber Resilience", "False Greens", "Verification"],
    contentMarkdown: [
      "Our analysis of over 14,000 enterprise backup jobs across diverse industry estates revealed a startling reality: nearly 7 in 10 backup configurations that report successful completion harbor latent recovery defects.",
      "",
      "These 'false greens' fall into four primary failure classes: volume mount timeouts, missing KMS encryption keys during enclave reconstitution, out-of-sequence database transaction logs, and unverified IAM role delegations.",
      "",
      "Because traditional backup software terminates its evaluation the moment bits are written to disk, these errors remain completely invisible until an actual recovery is attempted under live disaster conditions.",
      "",
      "By instituting automated cleanroom spin-ups and synthetic application mounting, MeshDefend surfaces these silent recovery failures immediately, allowing infrastructure teams to remediate posture drift before it threatens business continuity.",
    ].join("\n"),
    coverImageUrl: "",
    coverImageAlt: "Silent recovery failures diagram",
    authorName: "Ravi Chitloor",
    authorRole: "Co-Founder & CTO",
    authorAvatarUrl: "/images/author-ravi.jpg",
    readTimeMinutes: 7,
    layoutTemplate: "editorial",
    showToc: false,
    isFeatured: false,
    allowIndex: true,
    seoTitle: "",
    seoDescription: "",
    status: "published",
    publishedAt: "2026-09-02T00:00:00.000Z",
    sortOrder: 40,
  },
];

export const DEFAULT_SEED_PODCASTS: Array<Omit<WebsitePodcastEpisode, "id" | "createdAt" | "updatedAt">> = [
  {
    slug: "ep-03-the-false-green-epidemic",
    episodeNumber: "03",
    title: "The False Green Epidemic: Why Backups Complete but Recovery Fails",
    category: "Continuous Posture",
    guest: "Tejas Pandit & Infrastructure Panel",
    publishedLabel: "September 24, 2026",
    publishedAt: "2026-09-24T00:00:00.000Z",
    durationLabel: "11 min",
    youtubeUrl: "https://www.youtube.com/watch?v=P8Pb90RkOUY",
    youtubeId: "P8Pb90RkOUY",
    thumbnailUrl: "/images/yt-thumb-P8Pb90RkOUY.jpg",
    description:
      "The difference between backup completion and verifiable recovery: why successful snapshot logs routinely fail to mount during disaster drills, and how continuous posture testing prevents silent collapse.",
    showNotesMarkdown: "",
    chapters: [],
    isFeatured: true,
    status: "published",
    sortOrder: 10,
  },
  {
    slug: "ep-02-storage-engineering-enterprise-banking",
    episodeNumber: "02",
    title: "Storage Engineering & Automated Validation in Enterprise Banking",
    category: "Agentic AI",
    guest: "Tejas Pandit & Felix (STT)",
    publishedLabel: "September 20, 2026",
    publishedAt: "2026-09-20T00:00:00.000Z",
    durationLabel: "15 min",
    youtubeUrl: "https://www.youtube.com/watch?v=0Nth0uYx5Vk",
    youtubeId: "0Nth0uYx5Vk",
    thumbnailUrl: "/images/yt-thumb-0Nth0uYx5Vk.jpg",
    description:
      "Storage engineering in banking environments: architecting automated validation loops across distributed tape, disk, and object repositories without overwhelming secondary storage I/O.",
    showNotesMarkdown: "",
    chapters: [],
    isFeatured: false,
    status: "published",
    sortOrder: 20,
  },
  {
    slug: "ep-01-autonomous-operations-ai-infrastructure",
    episodeNumber: "01",
    title: "Autonomous Operations & AI Infrastructure: Beyond the Hype",
    category: "Autonomous Operations",
    guest: "Tejas Pandit & Technical Leaders",
    publishedLabel: "September 15, 2026",
    publishedAt: "2026-09-15T00:00:00.000Z",
    durationLabel: "15 min",
    youtubeUrl: "https://www.youtube.com/watch?v=2A46u6gUETc",
    youtubeId: "2A46u6gUETc",
    thumbnailUrl: "/images/yt-thumb-2A46u6gUETc.jpg",
    description:
      "A pragmatic dissection of enterprise AI data pipelines, training checkpoint persistence, and the overlooked vulnerability of recovery infrastructure supporting high-density compute clusters.",
    showNotesMarkdown: "",
    chapters: [],
    isFeatured: false,
    status: "published",
    sortOrder: 30,
  },
];

export const DEFAULT_SEED_NEWSROOM: Array<Omit<WebsiteNewsroomItem, "id" | "createdAt" | "updatedAt">> = [
  {
    slug: "kalaari-seed-funding",
    kind: "announcement",
    title: "MeshDefend Emerges from Stealth with $2.3M Led by Kalaari Capital",
    dateLabel: "November 2025",
    publication: "MeshDefend",
    summary:
      "Secured $2.3 million in funding to translate enterprise data protection investments into continuous business resilience.",
    ctaLabel: "Read announcement",
    url: "https://mediabrief.com/meshdefend-emerges-from-stealth-with-2-3-million-pre-seed-funding/",
    status: "published",
    sortOrder: 10,
  },
  {
    slug: "resoc-agent-mesh-platform",
    kind: "announcement",
    title: "Introducing Agent Mesh™ and the Resilience Operations Centre (ResOC™)",
    dateLabel: "2026",
    publication: "ResOC™ Platform",
    summary:
      "Unifying Business, IT, and Security with the world's first AI ResOps Engineer to bring agentic AI into enterprise resilience operations.",
    ctaLabel: "Explore ResOC™",
    url: "/platform/cyber-resilience",
    status: "published",
    sortOrder: 20,
  },
  {
    slug: "wtr-briefing-series",
    kind: "announcement",
    title: "What The Resilience (WTR): Engineering Conversations & Briefings",
    dateLabel: "2026",
    publication: "WTR Series",
    summary:
      "Exploring cleanroom recovery verification, multi-vendor telemetry, and autonomous resilience operations across enterprise infrastructure.",
    ctaLabel: "Listen to WTR",
    url: "/resources/podcast",
    status: "published",
    sortOrder: 30,
  },
  {
    slug: "news-economic-times",
    kind: "in_the_news",
    title: "AI enterprise ops startup MeshDefend raises $2.3 million in round led by Kalaari Capital",
    dateLabel: "November 6, 2025",
    publication: "The Economic Times",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://economictimes.indiatimes.com/tech/funding/ai-enterprise-ops-startup-meshdefend-raises-2-3-million-in-round-led-by-kalaari-capital/articleshow/125111852.cms",
    status: "published",
    sortOrder: 10,
  },
  {
    slug: "news-business-standard",
    kind: "in_the_news",
    title: "MeshDefend raises $2.3 million to bring AI intelligence to enterprise data",
    dateLabel: "November 6, 2025",
    publication: "Business Standard",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://www.business-standard.com/companies/start-ups/meshdefend-raises-2-3-million-to-bring-ai-intelligence-to-enterprise-data-125110501583_1.html",
    status: "published",
    sortOrder: 20,
  },
  {
    slug: "news-bw-disrupt",
    kind: "in_the_news",
    title: "MeshDefend Raises $2.3 Mn In Its Maiden External Funding Round",
    dateLabel: "November 6, 2025",
    publication: "BW Disrupt",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://www.bwdisrupt.com/article/meshdefend-raises-2-3-mn-in-its-maiden-external-funding-round-578586",
    status: "published",
    sortOrder: 30,
  },
  {
    slug: "news-mediabrief",
    kind: "in_the_news",
    title: "MeshDefend emerges from stealth with $2.3 million pre-seed funding to pioneer Agent Mesh™",
    dateLabel: "November 7, 2025",
    publication: "MediaBrief",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://mediabrief.com/meshdefend-emerges-from-stealth-with-2-3-million-pre-seed-funding/",
    status: "published",
    sortOrder: 40,
  },
  {
    slug: "news-kalaari-insights",
    kind: "in_the_news",
    title: "Why We Invested in MeshDefend — Autonomous Enterprise Resilience",
    dateLabel: "November 10, 2025",
    publication: "Kalaari Capital",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://kalaari.com/portfolio/mesh-defend",
    status: "published",
    sortOrder: 50,
  },
  {
    slug: "news-indian-startup-news",
    kind: "in_the_news",
    title: "Bengaluru-based MeshDefend raises $2.3M from Kalaari Capital & others",
    dateLabel: "November 6, 2025",
    publication: "Indian Startup News",
    summary: "",
    ctaLabel: "Read coverage",
    url: "https://indianstartupnews.com/funding/bengaluru-based-meshdefend-raises-23-million-from-kalaari-capital-others-10626680",
    status: "published",
    sortOrder: 60,
  },
];

export const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

/** Extracts an 11-character YouTube video ID from standard watch, short, live, embed, or bare IDs. */
export function parseYoutubeVideoId(rawInput: string): string {
  const input = rawInput.trim();
  if (!input) return "";
  if (YOUTUBE_ID_REGEX.test(input)) return input;

  try {
    const parsed = new URL(input);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
      return YOUTUBE_ID_REGEX.test(candidate) ? candidate : "";
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const vParam = parsed.searchParams.get("v") ?? "";
      if (YOUTUBE_ID_REGEX.test(vParam)) return vParam;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0]!)) {
        return YOUTUBE_ID_REGEX.test(parts[1]!) ? parts[1]! : "";
      }
    }
  } catch {
    return "";
  }
  return "";
}

/** Converts ISO 8601 YouTube durations like PT1H12M30S or PT11M5S into human-readable labels. */
export function parseYoutubeDurationIso(iso: string): string {
  const match = iso.trim().match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return "";
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2] ?? 0);
  const seconds = Number(match[3] ?? 0);
  const totalMinutes = Math.max(1, hours * 60 + minutes + (seconds >= 30 ? 1 : 0));
  if (totalMinutes >= 60) {
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return m > 0 ? `${h} hr ${m} min` : `${h} hr`;
  }
  return `${totalMinutes} min`;
}

/** Extracts chapter timestamps (e.g., "04:12 Cleanroom Verification") from YouTube descriptions. */
export function extractChaptersFromDescription(description: string): WebsitePodcastChapter[] {
  const chapters: WebsitePodcastChapter[] = [];
  const seen = new Set<number>();
  for (const rawLine of description.split(/\r?\n/)) {
    const line = rawLine.trim();
    const match = line.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—|•]?\s*(.+)$/);
    if (!match) continue;
    const timeLabel = match[1]!;
    const title = match[2]!.trim().slice(0, 140);
    if (!title) continue;
    const segments = timeLabel.split(":").map(Number);
    const seconds =
      segments.length === 3
        ? segments[0]! * 3600 + segments[1]! * 60 + segments[2]!
        : segments[0]! * 60 + segments[1]!;
    if (!Number.isFinite(seconds) || seen.has(seconds)) continue;
    seen.add(seconds);
    chapters.push({ timeLabel, seconds, title });
    if (chapters.length >= 40) break;
  }
  return chapters.sort((a, b) => a.seconds - b.seconds);
}

/** Normalizes any title/string into a URL-safe slug. */
export function slugifyWebsiteValue(raw: string, fallback = "blog", maxLen = 110): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
  return cleaned || fallback;
}

/** Estimates reading time from Markdown text (~220 WPM), excluding embedded image URIs. */
export function estimateReadTimeMinutes(markdown: string): number {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<img[^>]*>/gi, " ")
    .replace(/[#*_>`~|-]/g, " ")
    .trim();
  if (!plain) return 1;
  const words = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(90, Math.ceil(words / 220)));
}

/** Generates a crisp 1-2 sentence plain-text excerpt (~120-160 chars) without trailing ellipses. */
export function deriveExcerptFromMarkdown(markdown: string, maxLen = 160): string {
  const lines = markdown
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !l.startsWith("#") &&
        !l.startsWith(">") &&
        !l.startsWith("```") &&
        !l.startsWith("![") &&
        !/^<img\s+/i.test(l),
    );
  const joined = lines
    .join(" ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?u>/gi, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\.{3,}$/g, "")
    .trim();
  if (joined.length <= maxLen) return joined;

  const slice = joined.slice(0, maxLen);
  const sentenceBreak = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (sentenceBreak >= Math.min(80, Math.floor(maxLen * 0.5))) {
    return slice.slice(0, sentenceBreak + 1).trim();
  }
  const wordBreak = slice.lastIndexOf(" ");
  const cut = wordBreak > 60 ? slice.slice(0, wordBreak) : slice;
  return cut.replace(/[,;:\-–—]+$/g, "").trim();
}

/** Extracts the first safe image URL from Markdown content (`![alt](src)` or `<img src="...">`). */
export function extractFirstMarkdownImageUrl(markdown: string): string {
  if (!markdown) return "";
  const mdRegex = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdRegex.exec(markdown)) !== null) {
    const candidate = match[1]?.trim() ?? "";
    if (!candidate || /^\/images\/blog-[1-4]\.jpg$/i.test(candidate)) continue;
    if (
      /^data:image\/(png|jpeg|jpg|webp|gif|avif);base64,/i.test(candidate) ||
      candidate.startsWith("/api/") ||
      (candidate.startsWith("/") && !candidate.startsWith("//")) ||
      /^https?:\/\//i.test(candidate)
    ) {
      return candidate;
    }
  }
  const htmlMatch = markdown.match(/<img[^>]+src=["']([^"']+)["'][^>]*>/i);
  const htmlSrc = htmlMatch?.[1]?.trim() ?? "";
  if (
    htmlSrc &&
    !/^\/images\/blog-[1-4]\.jpg$/i.test(htmlSrc) &&
    (/^data:image\//i.test(htmlSrc) || /^https?:\/\//i.test(htmlSrc) || htmlSrc.startsWith("/"))
  ) {
    return htmlSrc;
  }
  return "";
}

/** Sanitizes website URLs (http/https, plus safe root-relative paths like /images/... when enabled). */
export function sanitizeWebsiteUrl(
  rawUrl: unknown,
  options: { allowRelative?: boolean; fallback?: string } = {},
): string {
  const fallback = options.fallback ?? "";
  if (typeof rawUrl !== "string") return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  if (options.allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return trimmed;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

/** Deep-merges partial CMS layout JSON with DEFAULT_WEBSITE_LAYOUT_CONFIG safely. */
export function mergeWebsiteLayoutConfig(raw: unknown): WebsiteLayoutConfig {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<WebsiteLayoutConfig>;
  const def = DEFAULT_WEBSITE_LAYOUT_CONFIG;

  const defaultSectionMap = new Map(def.home.sections.map((s) => [s.id, s]));
  const rawSections = Array.isArray(input.home?.sections) ? input.home!.sections : [];
  const mergedSectionsMap = new Map<WebsiteHomeSectionId, WebsiteHomeSectionConfig>();
  for (const s of rawSections) {
    if (!s || typeof s !== "object" || !defaultSectionMap.has(s.id)) continue;
    const base = defaultSectionMap.get(s.id)!;
    mergedSectionsMap.set(s.id, {
      id: base.id,
      label: typeof s.label === "string" && s.label.trim() ? s.label.trim() : base.label,
      visible: typeof s.visible === "boolean" ? s.visible : base.visible,
      order: typeof s.order === "number" && Number.isFinite(s.order) ? s.order : base.order,
    });
  }
  for (const base of def.home.sections) {
    if (!mergedSectionsMap.has(base.id)) {
      mergedSectionsMap.set(base.id, { ...base });
    }
  }
  const sections = [...mergedSectionsMap.values()].sort((a, b) => a.order - b.order);

  const rawResources = Array.isArray(input.chrome?.resourcesItems)
    ? input.chrome!.resourcesItems
    : def.chrome.resourcesItems;
  const normalizedResources = rawResources
    .filter((item): item is WebsiteResourceNavItem => Boolean(item && typeof item === "object" && item.label && item.href))
    .map((item, idx) => ({
      id: String(item.id || `res-${idx}`).trim(),
      label: String(item.label).trim().slice(0, 80),
      desc: String(item.desc ?? "").trim().slice(0, 180),
      href: sanitizeWebsiteUrl(item.href, { allowRelative: true, fallback: "/resources/blog" }),
      visible: item.visible !== false,
      sortOrder: typeof item.sortOrder === "number" && Number.isFinite(item.sortOrder) ? item.sortOrder : (idx + 1) * 10,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return {
    chrome: {
      ...def.chrome,
      ...(input.chrome ?? {}),
      resourcesItems: normalizedResources.length > 0 ? normalizedResources : def.chrome.resourcesItems,
      announcementCtaHref: sanitizeWebsiteUrl(input.chrome?.announcementCtaHref, { allowRelative: true }),
      primaryCtaHref: sanitizeWebsiteUrl(input.chrome?.primaryCtaHref, {
        allowRelative: true,
        fallback: def.chrome.primaryCtaHref,
      }),
    },
    home: {
      sections,
      resourcesShowcase: {
        ...def.home.resourcesShowcase,
        ...(input.home?.resourcesShowcase ?? {}),
      },
      heroOverrides: {
        ...def.home.heroOverrides,
        ...(input.home?.heroOverrides ?? {}),
      },
      ctaOverrides: {
        ...def.home.ctaOverrides,
        ...(input.home?.ctaOverrides ?? {}),
      },
    },
    blogLayout: {
      ...def.blogLayout,
      ...(input.blogLayout ?? {}),
      gridColumns:
        input.blogLayout?.gridColumns === 1 ||
        input.blogLayout?.gridColumns === 2 ||
        input.blogLayout?.gridColumns === 3
          ? input.blogLayout.gridColumns
          : def.blogLayout.gridColumns,
      defaultArticleTemplate:
        input.blogLayout?.defaultArticleTemplate === "split-hero" ||
        input.blogLayout?.defaultArticleTemplate === "with-toc"
          ? input.blogLayout.defaultArticleTemplate
          : "editorial",
    },
    podcastLayout: {
      ...def.podcastLayout,
      ...(input.podcastLayout ?? {}),
      playerMode: input.podcastLayout?.playerMode === "inline" ? "inline" : "modal",
      episodesPerPage:
        typeof input.podcastLayout?.episodesPerPage === "number" &&
        input.podcastLayout.episodesPerPage >= 2 &&
        input.podcastLayout.episodesPerPage <= 20
          ? Math.round(input.podcastLayout.episodesPerPage)
          : def.podcastLayout.episodesPerPage,
    },
    theme: {
      ...def.theme,
      ...(input.theme ?? {}),
      defaultTheme: input.theme?.defaultTheme === "dark" ? "dark" : "light",
    },
  };
}

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpenClawRunInput,
  collectLinkedInHiringPosts,
  normalizeOpenClawRow,
} from "./hiring-collectors/apify-collectors.js";
import {
  collectAshbyCompany,
  collectCareerJsonLdPage,
  collectGreenhouseCompany,
  collectLeverCompany,
} from "./hiring-collectors/free-ats.js";
import { collectGoogleNewsAndCommunity, collectSerperJobsAndX, collectUsaJobs } from "./hiring-collectors/free-boards-news.js";
import { computeSignalDedupeKey, detectAtsFromUrl } from "./hiring-collectors/types.js";

const mockDnsLookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("buildOpenClawRunInput enforces filter quirks and country sites", () => {
  const usInput = buildOpenClawRunInput({
    searchTerms: ["Cyber Resilience", "Business Resilience", "CISO", "Technology Risk", "IT Risk", "ExtraIgnored"],
    countryIndeed: "usa",
    maxResults: 25,
    hoursOld: 24,
  });
  assert.equal((usInput.searchTerms as string[]).length, 5);
  assert.deepEqual(usInput.sites, ["linkedin", "indeed", "glassdoor", "zip_recruiter"]);
  assert.equal("jobType" in usInput, false);
  assert.equal("isRemote" in usInput, false);
  assert.equal("easyApply" in usInput, false);

  const inInput = buildOpenClawRunInput({
    searchTerms: ["Cyber Resilience"],
    countryIndeed: "india",
    maxResults: 20,
    hoursOld: 24,
  });
  assert.deepEqual(inInput.sites, ["linkedin", "indeed", "glassdoor", "naukri"]);
  assert.equal((inInput.sites as string[]).includes("google"), false);
  assert.equal((inInput.sites as string[]).includes("bdjobs"), false);
});

test("normalizeOpenClawRow parses rich firmographics, salary, ATS url, and rejects CRO noise", () => {
  const valid = normalizeOpenClawRow(
    {
      id: "li-123",
      title: "VP, Cyber Resilience",
      company: "Acme Financial Corp",
      location: "New York, NY, US",
      site: "linkedin",
      date_posted: "2026-12-02",
      salary_min: 220000,
      salary_max: 280000,
      salary_currency: "USD",
      salary_interval: "yearly",
      company_industry: "Financial Services",
      company_employees_label: "1001-5000",
      company_revenue_label: "$1B+",
      company_rating: 4.1,
      job_url: "https://www.linkedin.com/jobs/view/123?trk=abc",
      job_url_direct: "https://boards.greenhouse.io/acmefinancial/jobs/999",
      description: "Lead global DORA and Rubrik cleanroom cyber recovery.",
    },
    "usa",
  );
  assert.ok(valid);
  assert.equal(valid.countryCode, "US");
  assert.equal(valid.salaryText, "USD 220,000-280,000 / yearly");
  assert.equal(valid.companyIndustry, "Financial Services");
  assert.deepEqual(detectAtsFromUrl(valid.directApplyUrl), {
    provider: "greenhouse",
    slug: "acmefinancial",
    domain: "",
  });

  const revNoise = normalizeOpenClawRow(
    {
      id: "in-999",
      title: "Chief Revenue Officer (CRO)",
      company: "SalesSaaS Inc",
      location: "Austin, TX",
      site: "indeed",
      job_url: "https://www.indeed.com/viewjob?jk=999",
      description: "Own sales pipeline, quota attainment, and RevOps.",
    },
    "usa",
  );
  assert.equal(revNoise, null);
});

test("free ATS collectors parse Greenhouse, Lever, Ashby, and JSON-LD career pages", async () => {
  const ghFetch = (async () =>
    new Response(
      JSON.stringify({
        jobs: [
          {
            id: 101,
            title: "Director of Business Continuity",
            absolute_url: "https://boards.greenhouse.io/acme/jobs/101",
            location: { name: "Bengaluru, India" },
            content: "<p>Manage ISO 22301 recovery drills.</p>",
            updated_at: "2026-12-01T10:00:00Z",
          },
          {
            id: 102,
            title: "Frontend Designer",
            absolute_url: "https://boards.greenhouse.io/acme/jobs/102",
            location: { name: "Remote" },
            content: "<p>Figma and CSS</p>",
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;

  const ghRes = await collectGreenhouseCompany(
    { id: "1", displayName: "Acme", atsProvider: "greenhouse", atsSlug: "acme", careerUrl: "", hqCountry: "IN", domain: "acme.com" },
    { fetchFn: ghFetch, dnsLookup: mockDnsLookup },
  );
  assert.equal(ghRes.length, 1);
  assert.equal(ghRes[0].countryCode, "IN");

  const leverFetch = (async () =>
    new Response(
      JSON.stringify([
        {
          id: "lv-1",
          text: "Technology Resilience Engineer",
          hostedUrl: "https://jobs.lever.co/acme/lv-1",
          categories: { location: "London, UK", commitment: "Full-time" },
          descriptionPlain: "Build automated failover.",
          createdAt: 1764662400000,
        },
      ]),
      { status: 200 },
    )) as unknown as typeof fetch;
  const lvRes = await collectLeverCompany(
    { id: "2", displayName: "Acme", atsProvider: "lever", atsSlug: "acme", careerUrl: "", hqCountry: "UK", domain: "acme.com" },
    { fetchFn: leverFetch, dnsLookup: mockDnsLookup },
  );
  assert.equal(lvRes.length, 1);
  assert.equal(lvRes[0].countryCode, "UK");

  const ashbyFetch = (async () =>
    new Response(
      JSON.stringify({
        jobs: [
          {
            id: "as-1",
            title: "Head of Cyber Risk",
            jobUrl: "https://jobs.ashbyhq.com/acme/as-1",
            location: "Remote - US",
            isRemote: true,
            descriptionPlain: "Own cyber risk posture.",
            publishedAt: "2026-12-01T00:00:00Z",
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;
  const asRes = await collectAshbyCompany(
    { id: "3", displayName: "Acme", atsProvider: "ashby", atsSlug: "acme", careerUrl: "", hqCountry: "US", domain: "acme.com" },
    { fetchFn: ashbyFetch, dnsLookup: mockDnsLookup },
  );
  assert.equal(asRes.length, 1);
  assert.equal(asRes[0].workMode, "remote");

  const jsonLdHtml = `<html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "JobPosting",
    title: "Chief Information Security Officer (CISO)",
    url: "https://careers.acme.com/jobs/ciso",
    datePosted: "2026-12-02",
    description: "Lead global security and cyber resilience.",
    hiringOrganization: { name: "Acme Corp" },
    jobLocation: { address: { addressLocality: "Mumbai", addressCountry: "India" } },
  })}</script></head></html>`;
  const ldFetch = (async () => new Response(jsonLdHtml, { status: 200 })) as unknown as typeof fetch;
  const ldRes = await collectCareerJsonLdPage(
    { id: "4", displayName: "Acme Corp", atsProvider: "custom", atsSlug: "", careerUrl: "https://careers.acme.com", hqCountry: "IN", domain: "acme.com" },
    { fetchFn: ldFetch, dnsLookup: mockDnsLookup },
  );
  assert.equal(ldRes.length, 1);
  assert.equal(ldRes[0].rawTitle, "Chief Information Security Officer (CISO)");
});

test("collectUsaJobs passes required Host, User-Agent, and Authorization-Key headers", async () => {
  const prevKey = process.env.USAJOBS_API_KEY;
  const prevUa = process.env.USAJOBS_USER_AGENT;
  process.env.USAJOBS_API_KEY = "test-usa-key";
  process.env.USAJOBS_USER_AGENT = "tester@meshdefend.ai";

  const seenHeaders: Array<Record<string, string>> = [];
  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    seenHeaders.push((init?.headers as Record<string, string>) ?? {});
    return new Response(
      JSON.stringify({
        SearchResult: {
          SearchResultItems: [
            {
              MatchedObjectId: "USA-1",
              MatchedObjectDescriptor: {
                PositionTitle: "Chief Information Security Officer",
                OrganizationName: "CISA",
                PositionURI: "https://www.usajobs.gov/job/123456",
                PositionLocationDisplay: "Washington, DC",
                PublicationStartDate: "2026-12-01",
                UserArea: { Details: { JobSummary: "Lead federal cyber resilience.", TeleworkEligible: true } },
              },
            },
          ],
        },
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  try {
    const res = await collectUsaJobs({ fetchFn: mockFetch });
    assert.ok(seenHeaders.length >= 1);
    assert.equal(seenHeaders[0].Host, "data.usajobs.gov");
    assert.equal(seenHeaders[0]["User-Agent"], "tester@meshdefend.ai");
    assert.equal(seenHeaders[0]["Authorization-Key"], "test-usa-key");
    assert.equal(res.candidates.length, 1);
    assert.equal(res.candidates[0].countryCode, "US");
  } finally {
    process.env.USAJOBS_API_KEY = prevKey;
    process.env.USAJOBS_USER_AGENT = prevUa;
  }
});

test("collectSerperJobsAndX classifies Workday career jobs and X hiring posts", async () => {
  const prevSerper = process.env.SERPER_API_KEY;
  process.env.SERPER_API_KEY = "test-serper";
  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        organic: [
          {
            title: "Global Head of Cyber Resilience - GlobalBank",
            link: "https://globalbank.wd5.myworkdayjobs.com/en-US/Careers/job/New-York/Global-Head-of-Cyber-Resilience_R123",
            snippet: "New York, NY - Lead cyber resilience program and DORA compliance.",
          },
          {
            title: "Jane Doe on X: We are hiring a VP of Technology Resilience",
            link: "https://x.com/janedoe/status/123456789",
            snippet: "We're hiring a VP of Technology Resilience in London! DM me.",
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;

  try {
    const res = await collectSerperJobsAndX({ fetchFn: mockFetch });
    assert.ok(res.candidates.some((c) => c.platform === "workday" && c.signalKind === "career_page_job"));
    assert.ok(res.candidates.some((c) => c.platform === "x_twitter" && c.signalKind === "x_hiring_post"));
  } finally {
    process.env.SERPER_API_KEY = prevSerper;
  }
});

test("collectSerperJobsAndX strips Myworkdayjobs.com noise and Google News scopes when:7d + employer name", async () => {
  const prevSerper = process.env.SERPER_API_KEY;
  process.env.SERPER_API_KEY = "test-serper";
  const serperFetch = (async () =>
    new Response(
      JSON.stringify({
        organic: [
          {
            title: "Job Application for Global Head of Cyber Resilience at Cloudflare - Greenhouse",
            link: "https://boards.greenhouse.io/cloudflare/jobs/12345",
            snippet: "San Francisco, CA - Own global cyber resilience architecture.",
          },
          {
            title: "Enterprise Risk Manager - Myworkdayjobs.com",
            link: "https://www.google.com/goto?url=opaque",
            snippet: "Opaque redirect should be skipped.",
          },
          {
            title: "Airbus Protect: Director of Business Continuity",
            link: "https://ag.wd3.myworkdayjobs.com/en-US/Airbus/job/Director-of-Business-Continuity_JR1",
            snippet: "Manage operational resilience.",
          },
        ],
      }),
      { status: 200 },
    )) as unknown as typeof fetch;

  let seenNewsUrl = "";
  const newsFetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (!seenNewsUrl && u.includes("news.google.com")) seenNewsUrl = u;
    if (u.includes("hn.algolia.com")) return new Response(JSON.stringify({ hits: [] }), { status: 200 });
    return new Response(
      `<rss><channel><item><title>Philip Martin Joins Uber as Chief Information Security Officer - SecurityWeek</title><link>https://news.google.com/rss/articles/uber-ciso-1</link><pubDate>${new Date().toUTCString()}</pubDate><source>SecurityWeek</source></item></channel></rss>`,
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  try {
    const serpRes = await collectSerperJobsAndX({ fetchFn: serperFetch });
    assert.equal(serpRes.candidates.some((c) => c.companyName.toLowerCase().includes("myworkdayjobs")), false);
    const cf = serpRes.candidates.find((c) => c.companyName === "cloudflare");
    assert.ok(cf);
    assert.equal(cf.rawTitle, "Global Head of Cyber Resilience");
    const ab = serpRes.candidates.find((c) => c.companyName === "Airbus");
    assert.ok(ab);
    assert.equal(ab.rawTitle, "Director of Business Continuity");

    const newsRes = await collectGoogleNewsAndCommunity(
      { fetchFn: newsFetch, dnsLookup: mockDnsLookup },
      { lookbackDays: 7 },
    );
    assert.ok(decodeURIComponent(seenNewsUrl).includes("when:7d"));
    const uberNews = newsRes.candidates.find((c) => c.companyName === "Uber");
    assert.ok(uberNews);
  } finally {
    process.env.SERPER_API_KEY = prevSerper;
  }
});

test("collectLinkedInHiringPosts uses isolated incrementalStateKey", async () => {
  const prevApify = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = "test-apify";
  let capturedInput: Record<string, unknown> = {};

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/runs") && init?.method === "POST") {
      capturedInput = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ data: { id: "run-1", status: "SUCCEEDED", defaultDatasetId: "ds-1" } }), { status: 200 });
    }
    return new Response(
      JSON.stringify([
        {
          urn: "urn:li:activity:999",
          url: "https://www.linkedin.com/feed/update/urn:li:activity:999",
          text: "We are hiring a Director of Cyber Resilience at Citadel Bank! Apply or DM me.",
          posted_at: { timestamp: Date.now() },
          author: { name: "Alex Smith", headline: "CISO at Citadel Bank", profile_url: "https://www.linkedin.com/in/alexsmith" },
        },
      ]),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  try {
    const res = await collectLinkedInHiringPosts({ maxPostsTotal: 25 }, { fetchFn: mockFetch, pollIntervalMs: 1 });
    assert.equal(capturedInput.incrementalStateKey, "meshdefend-hiring-radar-posts-v1");
    assert.equal(res.candidates.length, 1);
    assert.equal(res.candidates[0].signalKind, "linkedin_hiring_post");
    assert.equal(res.candidates[0].companyName, "Citadel Bank");
  } finally {
    process.env.APIFY_API_TOKEN = prevApify;
  }
});

test("computeSignalDedupeKey collapses cross-board job duplicates for same company/role/country", () => {
  const k1 = computeSignalDedupeKey({
    companyName: "Acme Financial Corp, Inc.",
    canonicalRoleTitle: "VP, Cyber Resilience",
    rawTitle: "VP, Cyber Resilience",
    countryCode: "US",
    postedAt: "2026-12-01T10:00:00Z",
    signalKind: "job_listing",
    canonicalUrl: "https://www.linkedin.com/jobs/view/1",
  });
  const k2 = computeSignalDedupeKey({
    companyName: "Acme Financial",
    canonicalRoleTitle: "VP, Cyber Resilience",
    rawTitle: "VP, Cyber Resilience",
    countryCode: "US",
    postedAt: "2026-12-02T10:00:00Z",
    signalKind: "career_page_job",
    canonicalUrl: "https://boards.greenhouse.io/acmefinancial/jobs/999",
  });
  assert.equal(k1, k2);
});

test("computeSignalDedupeKey stays identical across >14d boundary and VP synonym variants", () => {
  const kDay1 = computeSignalDedupeKey({
    companyName: "GlobalBank Inc.",
    canonicalRoleTitle: "VP, Cyber Resilience",
    rawTitle: "VP, Cyber Resilience",
    countryCode: "US",
    postedAt: "2026-11-01T10:00:00Z",
    signalKind: "job_listing",
    canonicalUrl: "https://www.linkedin.com/jobs/view/1",
  });
  const kDay22 = computeSignalDedupeKey({
    companyName: "GlobalBank",
    canonicalRoleTitle: "Vice President of Cyber Resilience",
    rawTitle: "Cyber Resilience VP — Americas",
    countryCode: "US",
    postedAt: "2026-11-23T10:00:00Z",
    signalKind: "career_page_job",
    canonicalUrl: "https://boards.greenhouse.io/globalbank/jobs/555",
  });
  assert.equal(kDay1, kDay22);
});

test("Serper caps num<=10, filters non-hiring X noise, Google News drops fraud stories, and exec_hire_news dedupes across outlets", async () => {
  const prevSerper = process.env.SERPER_API_KEY;
  process.env.SERPER_API_KEY = "test-serper";
  const requestedNums: number[] = [];
  const serperFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || "{}"));
    requestedNums.push(body.num);
    return new Response(
      JSON.stringify({
        organic: [
          {
            title: "Shereen Bhan",
            link: "https://x.com/ShereenBhan/status/12345",
            snippet: '"ai has made even bad hackers good" is the line every CISO quotes this week.',
          },
          {
            title: "Jobs - Chief Information Security Officer - LinkedIn",
            link: "https://www.linkedin.com/jobs/view/chief-information-security-officer-at-palo-alto-networks-991",
            snippet: "Santa Clara, CA - Lead cyber resilience.",
          },
          {
            title: "State Bank of India - Post",
            link: "https://x.com/TheOfficialSBI/status/9991",
            snippet: "We are hiring a Chief Information Security Officer (CISO) in Mumbai.",
          },
          {
            title: "VP of Cyber Resilience - CrowdStrike",
            link: "https://www.linkedin.com/jobs/view/vp-cyber-resilience-999",
            snippet: "Austin, TX - Lead cyber resilience engineering.",
          },
          {
            title: "Head of Business Continuity - HDFC Bank",
            link: "https://www.naukri.com/job-listings-head-business-continuity-hdfc-mumbai-123",
            snippet: "Mumbai - Manage RBI & DORA resilience.",
          },
        ],
      }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  const newsFetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes("hn.algolia.com")) return new Response(JSON.stringify({ hits: [] }), { status: 200 });
    return new Response(
      `<rss><channel>
        <item><title>Alkem Labs forensic audit finds alleged fraud involving former CISO - ETLegalWorld</title><link>https://news.google.com/rss/articles/fraud-1</link><pubDate>${new Date().toUTCString()}</pubDate><source>ETLegalWorld</source></item>
        <item><title>IDFC FIRST Bank appoints Hardik Thaker as CISO - Exchange4Media</title><link>https://news.google.com/rss/articles/idfc-1</link><pubDate>${new Date().toUTCString()}</pubDate><source>Exchange4Media</source></item>
      </channel></rss>`,
      { status: 200 },
    );
  }) as unknown as typeof fetch;

  try {
    const serpRes = await collectSerperJobsAndX({ fetchFn: serperFetch }, { numPerQuery: 20 });
    assert.ok(requestedNums.every((n) => n <= 10));
    assert.equal(serpRes.candidates.some((c) => c.rawTitle === "Shereen Bhan"), false);
    assert.equal(serpRes.candidates.some((c) => c.companyName === "Jobs"), false);
    assert.ok(serpRes.candidates.some((c) => c.companyName === "Palo Alto Networks" && c.platform === "linkedin"));
    assert.ok(serpRes.candidates.some((c) => c.companyName === "State Bank of India" && c.rawTitle !== "Post"));
    assert.ok(serpRes.candidates.some((c) => c.platform === "linkedin" && c.countryCode === "US"));
    assert.ok(serpRes.candidates.some((c) => c.platform === "naukri" && c.countryCode === "IN"));

    const newsRes = await collectGoogleNewsAndCommunity({ fetchFn: newsFetch, dnsLookup: mockDnsLookup }, { lookbackDays: 7 });
    assert.equal(newsRes.candidates.some((c) => c.rawTitle.includes("fraud")), false);
    assert.ok(newsRes.candidates.some((c) => c.companyName === "IDFC FIRST Bank"));

    const n1 = computeSignalDedupeKey({
      companyName: "IDFC FIRST Bank",
      canonicalRoleTitle: "Chief Information Security Officer (CISO)",
      rawTitle: "IDFC FIRST Bank appoints Hardik Thaker as CISO - IMPACT",
      countryCode: "IN",
      postedAt: "2026-11-11T08:00:00Z",
      signalKind: "exec_hire_news",
      canonicalUrl: "https://news.google.com/rss/articles/a1",
    });
    const n2 = computeSignalDedupeKey({
      companyName: "IDFC FIRST Bank",
      canonicalRoleTitle: "Chief Information Security Officer (CISO)",
      rawTitle: "Hardik Thaker appointed chief information security officer at IDFC FIRST Bank - Exchange4Media",
      countryCode: "IN",
      postedAt: "2026-11-11T08:00:00Z",
      signalKind: "exec_hire_news",
      canonicalUrl: "https://news.google.com/rss/articles/a2",
    });
    assert.equal(n1, n2);

    // Verify 1-year lookback (365d) triggers quarterly slices on Google News
    const seen1YUrls: string[] = [];
    const news1YFetch = (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes("news.google.com")) seen1YUrls.push(decodeURIComponent(u));
      if (u.includes("hn.algolia.com")) return new Response(JSON.stringify({ hits: [] }), { status: 200 });
      return new Response("<rss><channel></channel></rss>", { status: 200 });
    }) as unknown as typeof fetch;
    await collectGoogleNewsAndCommunity({ fetchFn: news1YFetch, dnsLookup: mockDnsLookup }, { lookbackDays: 365 });
    assert.ok(seen1YUrls.some((u) => u.includes("after:") && u.includes("before:")));
  } finally {
    process.env.SERPER_API_KEY = prevSerper;
  }
});

test("detectAtsFromUrl supports Greenhouse embeds, short-tenant & cluster Workday URLs, and safe ISO date handling", async () => {
  assert.deepEqual(
    detectAtsFromUrl("https://boards.greenhouse.io/embed/job_board?for=WizSecurity"),
    { provider: "greenhouse", slug: "wizsecurity", domain: "" },
  );
  assert.deepEqual(
    detectAtsFromUrl("https://ea.wd1.myworkdayjobs.com/en-US/careers"),
    { provider: "workday", slug: "https://ea.wd1.myworkdayjobs.com/en-US", domain: "ea" },
  );
  assert.deepEqual(
    detectAtsFromUrl("https://wd5.myworkdayjobs.com/en-US/Datadog/jobs"),
    { provider: "workday", slug: "https://wd5.myworkdayjobs.com/en-US", domain: "Datadog" },
  );

  const ghItems = await collectGreenhouseCompany(
    {
      id: "co-bad-date",
      displayName: "Acme Corp",
      atsProvider: "greenhouse",
      atsSlug: "acme",
      careerUrl: "",
      hqCountry: "US",
      domain: "acme.com",
    },
    {
      dnsLookup: mockDnsLookup,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            jobs: [
              {
                id: 99,
                title: "VP of Cyber Resilience",
                absolute_url: "https://boards.greenhouse.io/acme/jobs/99",
                location: { name: "Remote, US" },
                content: "<p>Lead cyber resilience and immutable recovery.</p>",
                updated_at: "not-a-valid-date",
              },
            ],
          }),
          { status: 200 },
        ),
    },
  );
  assert.equal(ghItems.length, 1);
  assert.equal(ghItems[0].postedAt, null);
  assert.equal(ghItems[0].countryCode, "US");
});

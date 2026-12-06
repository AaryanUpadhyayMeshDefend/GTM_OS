import assert from "node:assert/strict";
import test from "node:test";
import {
  diversifyApproachableHits,
  guessCompanyFromPost,
  scoreLinkedinApproachability,
  type ApproachableLinkedinHit,
} from "./pet-approachability.js";
import { classifyPetIntentDeterministic, executePetProposedAction, normalizePetText, sanitizeNavigatePath } from "./pet-copilot.js";

test("scoreLinkedinApproachability prioritizes buyer recovery pain over competitor webinars", () => {
  const buyerPain = scoreLinkedinApproachability({
    text: "Our security & infra teams just wrapped a ransomware tabletop exercise. Biggest bottleneck was validating immutable backup recovery points and mapping critical service dependencies before hitting RTO. Anyone else struggling with hybrid cloud failover drills?",
    author: "Sarah Chen",
    headline: "VP of Infrastructure & Cyber Resilience at FinTrust",
    company: "FinTrust Bank",
    likes: 24,
    comments: 7,
  });

  const vendorWebinar = scoreLinkedinApproachability({
    text: "Proud to announce Rubrik was named a Leader! Join our webinar and register now — save your spot at booth #204 and download our ebook! Link in comments.",
    author: "Rubrik Marketing",
    headline: "Enterprise Data Security",
    company: "Rubrik",
    likes: 35,
    comments: 2,
  });

  const claimedBuyer = scoreLinkedinApproachability({
    text: "Evaluating options for DORA operational resilience and Commvault recovery readiness visibility.",
    author: "Rajesh Patel",
    headline: "CISO at MetroBank",
    company: "MetroBank",
    hasActiveLock: true,
    claimedByName: "Aaryan",
  });

  assert.ok(buyerPain.score >= 70, `Expected high buyer score, got ${buyerPain.score}`);
  assert.equal(buyerPain.angle, "Warm DM");
  assert.ok(buyerPain.painSignals.length >= 2);

  assert.ok(vendorWebinar.score < buyerPain.score);
  assert.equal(vendorWebinar.angle, "Competitor Counter");
  assert.equal(vendorWebinar.isPromoNoise, true);

  assert.equal(claimedBuyer.angle, "Already Claimed");
  assert.match(claimedBuyer.reason, /Claimed by Aaryan/i);
});

test("classifyPetIntentDeterministic handles Hinglish typo LinkedIn approach prompt & slash commands", () => {
  const hinglishPrompt = classifyPetIntentDeterministic(
    "aaj linkdin post that meshdenfed can aproch related to us dikha aur navigate kar",
    "/rfp-radar",
  );
  assert.ok(hinglishPrompt);
  assert.equal(hinglishPrompt.tool, "linkedin_approach");
  assert.equal(hinglishPrompt.dateWindow, "today");
  assert.equal(hinglishPrompt.navigateUser, true);
  assert.equal(hinglishPrompt.query, "");

  const crossPrompt = classifyPetIntentDeterministic(
    "kaunsi companies CISO hire kar rahi hain jinpe pichle 90 din mein incident bhi hua hai?",
    "/hiring-radar",
  );
  assert.ok(crossPrompt);
  assert.equal(crossPrompt.tool, "cross_correlate");

  const rfpPrompt = classifyPetIntentDeterministic("/rfps india", "/social-intelligence");
  assert.ok(rfpPrompt);
  assert.equal(rfpPrompt.tool, "rfps_search");
  assert.equal(rfpPrompt.country, "IN");
  assert.equal(rfpPrompt.navigateUser, true);

  const followUpWrite = classifyPetIntentDeterministic(
    "Kal subah ke liye Acme Corp par follow-up set kar do",
    "/cyber-incidents",
  );
  assert.ok(followUpWrite);
  assert.equal(followUpWrite.tool, "personal_workspace");
  assert.equal(followUpWrite.wantsWriteAction, "followup");
});

test("sanitizeNavigatePath enforces strict internal route whitelist", () => {
  assert.equal(
    sanitizeNavigatePath("/social-intelligence?view=approachable&from=2026-12-06"),
    "/social-intelligence?view=approachable&from=2026-12-06",
  );
  assert.equal(sanitizeNavigatePath("/rfp-radar?id=abc"), "/rfp-radar?id=abc");
  assert.equal(sanitizeNavigatePath("https://evil.example/phish"), null);
  assert.equal(sanitizeNavigatePath("//evil.example"), null);
  assert.equal(sanitizeNavigatePath("/unknown-route?x=1"), null);
});

test("normalizePetText and classifyPetIntentDeterministic handle natural typo-laden LinkedIn & Cyber Resilience queries", () => {
  assert.equal(
    normalizePetText("solinkdin psot cyber resurity meshdenfed aproch"),
    "so linkedin post cyber resilience security meshdefend approach",
  );

  const q1 = classifyPetIntentDeterministic(
    "show me some goood linkdin post that can help meshdefend like same scope",
    "/rfp-radar",
  );
  assert.ok(q1);
  assert.equal(q1.tool, "linkedin_approach");
  assert.equal(q1.query, "");
  assert.equal(q1.navigateUser, true);

  const q2 = classifyPetIntentDeterministic("solinkdin post", "/social-intelligence");
  assert.ok(q2);
  assert.equal(q2.tool, "linkedin_approach");
  assert.equal(q2.query, "");

  const q3 = classifyPetIntentDeterministic("ok show me good psot of cyber resilince", "/social-intelligence");
  assert.ok(q3);
  assert.equal(q3.tool, "linkedin_approach");
  assert.equal(q3.query, "cyber resilience");

  const q4 = classifyPetIntentDeterministic("so good linkdin post of cyber resurity", "/social-intelligence");
  assert.ok(q4);
  assert.equal(q4.tool, "linkedin_approach");
  assert.equal(q4.query, "cyber resilience security");

  const scoped = classifyPetIntentDeterministic("show me linkedin posts for same scope", "/rfp-radar", {
    entityContext: {
      scope: "rfp",
      entityId: "r-1",
      title: "Incident Disaster Recovery & Cleanroom Readiness",
      subtitle: "Commvault",
    },
  });
  assert.ok(scoped);
  assert.equal(scoped.tool, "linkedin_approach");
  assert.match(scoped.query, /disaster recovery|cleanroom|commvault/i);
});

test("guessCompanyFromPost never extracts persona role titles as company names", () => {
  assert.equal(
    guessCompanyFromPost(
      "",
      "Cybersecurity Strategy & Risk Leader | Fractional CISO & AI Governance Advisor | B2B Tech Brand Partner |",
      "Marcel Velica",
    ),
    "",
  );
  assert.equal(
    guessCompanyFromPost("", "Partner - Ballistic Ventures / Senior Advisor - Warburg Pincus / 4 x CISO", "Phil Venables"),
    "Ballistic Ventures",
  );
  assert.equal(guessCompanyFromPost("", "VP Security at FinTrust Bank", "Sarah Chen"), "FinTrust Bank");
  assert.equal(
    guessCompanyFromPost("", "Cofounder @ Soteria. Preventing, detecting, and responding to security incidents.", "Paul Ihme"),
    "Soteria",
  );
  assert.equal(guessCompanyFromPost("", "674 followers", "MS IT Tech News"), "");
  assert.equal(guessCompanyFromPost("", "🚀 Cloud Consultant | Enterprise Architecture", "Shree O."), "");
  assert.equal(guessCompanyFromPost("", "Strategic Partnerships & Business Growth", "Erlon Vecchi"), "");
});

test("scoreLinkedinApproachability ranks real CISO buyers above follower news pages", () => {
  const realCiso = scoreLinkedinApproachability({
    text: "How do you protect crown jewels and verify cleanroom recovery readiness after ransomware?",
    author: "Helen Patton",
    headline: "Cybersecurity Executive | CISO | Enterprise Risk",
    likes: 15,
    comments: 4,
  });
  const followerNewsPage = scoreLinkedinApproachability({
    text: "Locked out at 3 a.m. during backup vault attack? What is your ransomware recovery strategy?",
    author: "MS IT Tech News",
    headline: "674 followers",
    likes: 5,
    comments: 1,
  });
  assert.ok(realCiso.score > followerNewsPage.score, `${realCiso.score} should beat ${followerNewsPage.score}`);
  assert.equal(followerNewsPage.angle, "Expert Comment");
});

test("classifyPetIntentDeterministic routes note tab requests even right after LinkedIn turns", () => {
  const priorHistory: any[] = [
    {
      id: "a1",
      role: "assistant",
      content: "Surfaced 6 diverse approachable LinkedIn posts",
      cards: [{ id: "1", entityType: "linkedin", title: "Helen Patton", subtitle: "", summary: "", inAppHref: "/social-intelligence" }],
      createdAt: new Date().toISOString(),
    },
  ];

  const noteCmd = classifyPetIntentDeterministic("go to the note tab and wrtie a note for me", "/social-intelligence", {
    recentMessages: priorHistory,
  });
  assert.ok(noteCmd);
  assert.equal(noteCmd.tool, "personal_workspace");
  assert.equal(noteCmd.wantsWriteAction, "note");
  assert.equal(noteCmd.navigateUser, true);

  const noteCmd2 = classifyPetIntentDeterministic("so to the note for me", "/social-intelligence", {
    recentMessages: priorHistory,
  });
  assert.ok(noteCmd2);
  assert.equal(noteCmd2.tool, "personal_workspace");
  assert.equal(noteCmd2.wantsWriteAction, "note");

  const howTypo = classifyPetIntentDeterministic("how me some goood linkdin post that can help meshdefend like same scope");
  assert.ok(howTypo);
  assert.equal(howTypo.tool, "linkedin_approach");
  assert.equal(howTypo.query, "");
});

test("diversifyApproachableHits enforces author cap and balances Watchlist + People Tracker", () => {
  const mkHit = (
    id: string,
    author: string,
    sourceTable: "social_linkedin_posts" | "people_tracker_posts",
    score: number,
  ): ApproachableLinkedinHit => ({
    id,
    sourceTable,
    author,
    authorHeadline: "CISO",
    authorCompany: "TestCo",
    authorProfileUrl: "",
    postUrl: `https://www.linkedin.com/feed/update/${id}`,
    publishedAt: "2026-12-01T00:00:00Z",
    text: "Cyber recovery post",
    snippet: "Cyber recovery post",
    likes: 10,
    comments: 2,
    keywordOrTopic: "cyber resilience",
    isSaved: false,
    outreachLock: null,
    approachScore: score,
    approachAngle: "Expert Comment",
    approachReason: "Matches cyber recovery",
    painSignals: ["cyber recovery"],
    stackMentions: [],
    inAppHref: "/social-intelligence",
  });

  const peopleHits = [
    mkHit("p1", "Phil Venables", "people_tracker_posts", 90),
    mkHit("p2", "Phil Venables", "people_tracker_posts", 88),
    mkHit("p3", "Phil Venables", "people_tracker_posts", 85),
    mkHit("p4", "Marcel Velica", "people_tracker_posts", 82),
    mkHit("p5", "Marcel Velica", "people_tracker_posts", 80),
  ];
  const socialHits = [
    mkHit("s1", "Alice Wong", "social_linkedin_posts", 78),
    mkHit("s2", "Bob Patel", "social_linkedin_posts", 74),
    mkHit("s3", "Carlos Diaz", "social_linkedin_posts", 70),
  ];

  const diverse = diversifyApproachableHits(socialHits, peopleHits, 6, 2);
  assert.equal(diverse.length, 6);
  const philCount = diverse.filter((h) => h.author === "Phil Venables").length;
  const marcelCount = diverse.filter((h) => h.author === "Marcel Velica").length;
  const watchlistCount = diverse.filter((h) => h.sourceTable === "social_linkedin_posts").length;
  assert.ok(philCount <= 2, `Phil appeared ${philCount} times`);
  assert.ok(marcelCount <= 2, `Marcel appeared ${marcelCount} times`);
  assert.ok(watchlistCount >= 2, `Expected Watchlist posts included, got ${watchlistCount}`);
});

test("classifyPetIntentDeterministic strips cross-radar filler cleanly and routes Studio post creation", () => {
  const crossQ = classifyPetIntentDeterministic("Kaunsi hiring companies par recent incident bhi hua hai?", "/hiring-radar");
  assert.ok(crossQ);
  assert.equal(crossQ.tool, "cross_correlate");
  // "CISO" wasn't in this starter prompt — query should not retain filler words that kill display matching
  assert.equal(crossQ.query, "");

  const studioPost = classifyPetIntentDeterministic("write a linkedin post about cleanroom cyber resilience", "/");
  assert.ok(studioPost);
  assert.equal(studioPost.tool, "draft_outreach");
  assert.equal(studioPost.wantsWriteAction, "studio");

  const collisionPrompt = classifyPetIntentDeterministic("check if anyone claimed Honeywell", "/cyber-incidents");
  assert.ok(collisionPrompt);
  assert.equal(collisionPrompt.tool, "account_collision");
  assert.equal(collisionPrompt.company.toLowerCase(), "honeywell");

  const ukHiring = classifyPetIntentDeterministic("show UK hiring openings for CISO", "/hiring-radar");
  assert.ok(ukHiring);
  assert.equal(ukHiring.tool, "hiring_search");
  assert.equal(ukHiring.country, "UK");

  const blogRansomware = classifyPetIntentDeterministic("find Web Intel blogs on ransomware", "/blog-intelligence");
  assert.ok(blogRansomware);
  assert.equal(blogRansomware.tool, "blogs_search");
  assert.equal(blogRansomware.query, "ransomware");
});

test("classifyPetIntentDeterministic respects active open entityContext for 'this rfp' and 'this incident'", () => {
  const rfpEntity = {
    scope: "rfp",
    entityId: "rfp-123",
    title: "Enterprise Cleanroom Cyber Recovery & Immutable Vault Modernization",
    subtitle: "City of Austin · RFP-2026-991",
  };

  const fitQ = classifyPetIntentDeterministic("Does this RFP fit MeshDefend cleanroom?", "/rfp-radar", {
    entityContext: rfpEntity,
  });
  assert.ok(fitQ);
  assert.equal(fitQ.tool, "general_rag");
  assert.equal(fitQ.navigateUser, false);
  assert.equal(fitQ.company, "City of Austin");
  assert.match(fitQ.query, /Cleanroom Cyber Recovery/i);

  const listOther = classifyPetIntentDeterministic("Show me other US RFPs", "/rfp-radar", {
    entityContext: rfpEntity,
  });
  assert.ok(listOther);
  assert.equal(listOther.tool, "rfps_search");
  assert.equal(listOther.country, "US");

  const fuAction = classifyPetIntentDeterministic("Add a follow-up for this RFP", "/rfp-radar", {
    entityContext: rfpEntity,
  });
  assert.ok(fuAction);
  assert.equal(fuAction.tool, "personal_workspace");
  assert.equal(fuAction.wantsWriteAction, "followup");

  const incExplain = classifyPetIntentDeterministic("Explain this incident", "/cyber-incidents", {
    entityContext: {
      scope: "incident",
      entityId: "inc-55",
      title: "Metro Transit Ransomware Outage",
      subtitle: "Metro Transit Authority · critical",
    },
  });
  assert.ok(incExplain);
  assert.equal(incExplain.tool, "general_rag");
  assert.equal(incExplain.company, "Metro Transit Authority");
});

test("Pet Copilot extracts severityFilter cleanly, avoids hijacking informational message queries, and keeps dueInDays=0 / nullable claim lock fields", async () => {
  const critInc = classifyPetIntentDeterministic("show critical ransomware incidents in US", "/");
  assert.ok(critInc);
  assert.equal(critInc.tool, "incidents_search");
  assert.equal(critInc.severityFilter, "critical");
  assert.equal(critInc.country, "US");
  assert.equal(critInc.query, "ransomware");

  const infoQuestion = classifyPetIntentDeterministic("explain the warning message", "/cyber-incidents");
  assert.equal(infoQuestion, null);

  const incWarningQuestion = classifyPetIntentDeterministic("explain the warning message in this incident", "/cyber-incidents");
  assert.notEqual(incWarningQuestion?.tool, "draft_outreach");

  const dmIntent = classifyPetIntentDeterministic("Draft comment & DM for #1", "/social-intelligence");
  assert.ok(dmIntent);
  assert.equal(dmIntent.tool, "draft_outreach");

  const fuQueries: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    query: async (sql: string, params: unknown[] = []) => {
      fuQueries.push({ sql, params });
      if (sql.includes("FROM account_outreach_locks")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO account_outreach_locks")) {
        return {
          rows: [{ id: "lock-1", normalized_company: "acme", cooldown_until: "2026-12-20T00:00:00Z" }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM personal_follow_ups")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO personal_follow_ups")) {
        return { rows: [{ id: "fu-0" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const actor = {
    oid: "rep-1",
    name: "Rep",
    email: "rep@meshdefend.ai",
    department: "GTM",
    roles: ["member" as const],
  };

  const claimed = await executePetProposedAction({
    pool: mockPool as any,
    boss: undefined,
    actor,
    kind: "claim_outreach_lock",
    args: { company: "Acme Corp", sourceEntityType: null, sourceEntityId: null },
  });
  assert.match(claimed.summary, /Acme Corp/i);

  await executePetProposedAction({
    pool: mockPool as any,
    boss: undefined,
    actor,
    kind: "create_personal_followup",
    args: { title: "Call today", company: "Acme Corp", dueInDays: 0 },
  });
  const insFu = fuQueries.find((q) => q.sql.includes("INSERT INTO personal_follow_ups"));
  assert.ok(insFu);
  const dueIso = String(insFu.params[insFu.params.length - 1]);
  const deltaHours = Math.abs(new Date(dueIso).getTime() - Date.now()) / 3600_000;
  assert.ok(deltaHours < 1, `Expected dueInDays=0 to schedule immediately, got deltaHours=${deltaHours}`);
});

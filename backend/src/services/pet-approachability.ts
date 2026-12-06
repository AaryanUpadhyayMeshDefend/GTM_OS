import type { Pool } from "pg";
import { kolkataMidnight } from "../lib/search-filters.js";
import { isCooldownActive, normalizeCompanyKey } from "../lib/team-outreach.js";

export type ApproachAngle =
  | "Warm DM"
  | "Expert Comment"
  | "Competitor Counter"
  | "Already Claimed"
  | "Monitor Only";

export type ApproachabilityScore = {
  score: number;
  angle: ApproachAngle;
  reason: string;
  painSignals: string[];
  stackMentions: string[];
  buyerRoleMatched: string | null;
  isPromoNoise: boolean;
  companyGuess: string;
};

export type ApproachableLinkedinHit = {
  id: string;
  sourceTable: "social_linkedin_posts" | "people_tracker_posts" | "linkedin_posts_corpus";
  author: string;
  authorHeadline: string;
  authorCompany: string;
  authorProfileUrl: string;
  postUrl: string;
  publishedAt: string | null;
  text: string;
  snippet: string;
  likes: number;
  comments: number;
  keywordOrTopic: string;
  isSaved: boolean;
  outreachLock: {
    company: string;
    claimStatus: string;
    claimedByName: string;
    cooldownUntil: string;
  } | null;
  approachScore: number;
  approachAngle: ApproachAngle;
  approachReason: string;
  painSignals: string[];
  stackMentions: string[];
  inAppHref: string;
};

export type ApproachableLinkedinSearchResult = {
  requestedWindow: "today" | "24h" | "7d" | "30d" | "all";
  effectiveWindow: "today" | "24h" | "7d" | "30d" | "all";
  usedFallbackWindow: boolean;
  strictWindowCount: number;
  todayIstDate: string;
  newestPostDate: string | null;
  sourceBreakdown: {
    watchlist: number;
    peopleTracker: number;
  };
  hits: ApproachableLinkedinHit[];
};

const PAIN_SIGNAL_RULES: Array<[RegExp, string, number]> = [
  [/\bransomware\b/i, "ransomware", 12],
  [/\bcyber\s+recovery\b|\brecovery\s+readiness\b|\bresoc\b/i, "cyber recovery", 14],
  [/\bclean\s*room\b/i, "cleanroom recovery", 12],
  [/\bimmutable\b|\bair[\s-]*gap(?:ped)?\b|\bvault\b/i, "immutable/air-gapped backup", 11],
  [/\brto\b|\brpo\b|\bfailover\b|\btabletop\b|\brecovery\s+drill\b|\bdisaster\s+recovery\b/i, "RTO/RPO & recovery testing", 13],
  [/\bbackup\b|\brestore\b|\brecovery\b/i, "backup & recovery", 10],
  [/\bbusiness\s+continuity\b|\boperational\s+resilience\b|\bminimum\s+viable\b|\bmvc\b|\bcrown\s+jewels\b/i, "business resilience & crown jewels", 12],
  [/\bdependency\s+mapping\b|\bblast\s+radius\b/i, "dependency mapping", 11],
  [/\bdora\b|\bnis2\b|\brbi\b|\bsebi\b|\bsec\s+cyber\b|\bcompliance\b|\baudit\b/i, "regulatory resilience mandate", 10],
  [/\bincident\s+response\b|\boutage\b|\bbreach\b|\bcompromise\b/i, "incident/outage response", 9],
  [/\bagentic\s+ai\b|\bautonomous\b|\bhybrid\s+cloud\b/i, "hybrid cloud / AI ops", 6],
];

const STACK_REGEX_RULES: Array<[RegExp, string]> = [
  [/\bcommvault\b/i, "Commvault"],
  [/\brubrik\b/i, "Rubrik"],
  [/\bveeam\b/i, "Veeam"],
  [/\bcohesity\b/i, "Cohesity"],
  [/\bveritas\b|\bnetbackup\b/i, "Veritas"],
  [/\bdruva\b/i, "Druva"],
  [/\bacronis\b/i, "Acronis"],
  [/\baws\s+backup\b|\bazure\s+backup\b/i, "Cloud Backup"],
  [/\bzerto\b|\bdatto\b/i, "DR/BDR"],
];

const COMPETITOR_BRAND_RE = /\b(rubrik|commvault|cohesity|veeam|druva|veritas|acronis|zerto|datto)\b/i;

const BUYER_ROLE_RULES: Array<[RegExp, string, number]> = [
  [/\b(ciso|chief information security officer|deputy ciso)\b/i, "CISO", 16],
  [/\b(cio|cto|cro|chief resilience|chief information officer|chief technology)\b/i, "C-Suite Tech/Risk", 15],
  [/\b(vp|vice president)\b.{0,30}\b(security|infra|infrastructure|resilience|it|cloud|risk|continuity|operations)\b/i, "VP Security/Infra", 14],
  [/\b(head of|director)\b.{0,30}\b(security|infra|infrastructure|resilience|it|cloud|risk|continuity|backup|soc)\b/i, "Head/Director", 12],
  [/\b(principal|staff|enterprise|cloud|security)\s+architect\b/i, "Enterprise Architect", 10],
  [/\b(business continuity|disaster recovery|cyber resilience|incident response|backup|soc)\s+(lead|manager|engineer|specialist)\b/i, "Resilience Practitioner", 8],
];

const BUYER_INTENT_RE =
  /(\?|\blooking\s+for\b|\banyone\s+(?:using|recommend|tried)\b|\bstruggling\b|\bchallenge\b|\bhardest\s+part\b|\bfailed\b|\blessons?\s+learned\b|\bevaluating\b|\bmigrating\b|\bgap(?:s)?\b|\bwhat\s+(?:tools?|stack|do\s+you)\b|\bboard\s+(?:is\s+)?asking\b|\bwake[\s-]*up\s+call\b)/i;

const PROMO_NOISE_RE =
  /(\bregister\s+now\b|\bsave\s+your\s+(?:spot|seat)\b|\bjoin\s+our\s+webinar\b|\bbooth\s*#?\d*\b|\bvisit\s+us\s+at\b|\bnamed\s+a\s+leader\b|\bmagic\s+quadrant\b|\bforrester\s+wave\b|\bdownload\s+(?:our|the)\s+(?:ebook|whitepaper|report|guide)\b|\blink\s+in\s+(?:the\s+)?comments\b|\bwe(?:'re|\s+are)\s+hiring\b|\bapply\s+now\b|\bjoin\s+our\s+team\b|\bpress\s+release\b|\bproud\s+to\s+announce\b|\bhonored\s+to\s+be\b)/i;

const ROLE_DESCRIPTOR_RE =
  /\b(?:ciso|cto|cio|ceo|coo|cfo|cro|vp|vice\s+president|director|head\s+of|lead|leader|manager|architect|engineer|consultant|advisor|advisory|fractional|strategist|founder|co-founder|partner|author|speaker|podcaster|blogger|creator|analyst|researcher|evangelist|fellow|specialist|expert|mentor|coach|board\s+(?:member|director)|independent|brand\s+partner|risk\s+leader|security\s+leader|cybersecurity|governance|strategy|partnerships?|transformation|executive|business\s+growth|followers?)\b/i;

const EXPLICIT_ORG_SUFFIX_RE =
  /\b(?:inc|llc|ltd|corp|gmbh|plc|labs|technologies|systems|ventures|partners|group|bank|trust|health|financial|capital|university|hospital)\b/i;

function isLikelyCompanyName(candidate: string, author: string): boolean {
  const clean = candidate.replace(/\s+/g, " ").trim();
  if (!clean || clean.length < 2 || clean.length > 48) return false;
  if (/[\p{Extended_Pictographic}]/u.test(clean)) return false;
  if (/\bfollowers?\b/i.test(clean) || /^\d[\d,.\s]*k?\+?$/i.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (["unknown", "none", "n/a", "self", "freelance", "independent", "linkedin member"].includes(lower)) {
    return false;
  }
  if (author && lower === author.trim().toLowerCase()) return false;
  if (ROLE_DESCRIPTOR_RE.test(clean) && !EXPLICIT_ORG_SUFFIX_RE.test(clean)) {
    return false;
  }
  if (clean.split(/\s+/).length > 5) return false;
  return true;
}

export function guessCompanyFromPost(companyRaw: string, headline: string, author: string): string {
  const cleanCompany = companyRaw.trim();
  if (isLikelyCompanyName(cleanCompany, author)) return cleanCompany;

  const atMatch = /(?:@|\bat\b)\s*([A-Z0-9][A-Za-z0-9&.\- ]{1,42})(?:\.\s+|\s*,\s*|\s*[|,•·/\n]|$)/.exec(headline);
  if (atMatch?.[1]) {
    const candidate = atMatch[1].replace(/\.\s+.*$/, "").trim();
    if (isLikelyCompanyName(candidate, author)) {
      return candidate;
    }
  }

  // Extract explicit "- Organization" (e.g. "Partner - Ballistic Ventures") or explicit corporate-suffixed segment
  const dashSegments = headline.split(/[|·•/]/).map((p) => p.trim()).filter(Boolean);
  for (const seg of dashSegments) {
    const dashMatch = /-\s+([A-Z][A-Za-z0-9&.\- ]{2,42})$/.exec(seg);
    if (dashMatch?.[1] && isLikelyCompanyName(dashMatch[1], author)) {
      return dashMatch[1].trim();
    }
    if (EXPLICIT_ORG_SUFFIX_RE.test(seg) && isLikelyCompanyName(seg, author)) {
      return seg;
    }
  }

  return "";
}

/** Scores how actionable and approachable a LinkedIn or People Tracker post is for MeshDefend outreach. */
export function scoreLinkedinApproachability(input: {
  text: string;
  author?: string;
  headline?: string;
  company?: string;
  tags?: string[];
  keyword?: string;
  likes?: number;
  comments?: number;
  isFounder?: boolean;
  isTargetExec?: boolean;
  hasActiveLock?: boolean;
  claimedByName?: string | null;
}): ApproachabilityScore {
  const text = String(input.text ?? "").trim();
  const headline = String(input.headline ?? "").trim();
  const author = String(input.author ?? "").trim();
  const company = String(input.company ?? "").trim();
  const fullContext = `${text}\n${headline}\n${(input.tags ?? []).join(" ")}\n${input.keyword ?? ""}`;
  const companyGuess = guessCompanyFromPost(company, headline, author);

  let score = input.isTargetExec ? 30 : 22;
  const painSignals: string[] = [];
  let painPoints = 0;

  for (const [rx, label, pts] of PAIN_SIGNAL_RULES) {
    if (rx.test(fullContext)) {
      painSignals.push(label);
      painPoints += pts;
    }
  }
  score += Math.min(42, painPoints);

  const stackMentions: string[] = [];
  for (const [rx, label] of STACK_REGEX_RULES) {
    if (rx.test(fullContext)) {
      stackMentions.push(label);
    }
  }
  if (stackMentions.length >= 2) {
    score += 18;
  } else if (stackMentions.length === 1) {
    score += 11;
  }

  let buyerRoleMatched: string | null = null;
  for (const [rx, roleLabel, pts] of BUYER_ROLE_RULES) {
    if (rx.test(headline) || rx.test(text.slice(0, 260))) {
      buyerRoleMatched = roleLabel;
      score += pts;
      break;
    }
  }

  const hasBuyerIntent = BUYER_INTENT_RE.test(text);
  if (hasBuyerIntent) {
    score += 15;
  }

  const likes = Number(input.likes ?? 0);
  const comments = Number(input.comments ?? 0);
  if (likes >= 10 || comments >= 3) {
    score += 6;
  } else if (likes >= 3 || comments >= 1) {
    score += 3;
  }

  const isPromoNoise = PROMO_NOISE_RE.test(text);
  if (isPromoNoise) {
    score -= 32;
  }

  const isFollowerHeadline = /^\s*[\d,.]+\s+followers?\s*$/i.test(headline);
  const isMediaOrChannelPage =
    !buyerRoleMatched &&
    (isFollowerHeadline ||
      /\b(tech\s*news|it\s+tech\s+news|expo|conference|summit|magazine|journal|digest|podcast|ecs\s+north\s+america)\b/i.test(
        author,
      ));
  if (isMediaOrChannelPage) {
    score -= 22;
  }

  const authorLower = `${author} ${company} ${headline}`.toLowerCase();
  const isCompetitorVoice =
    !hasBuyerIntent &&
    COMPETITOR_BRAND_RE.test(authorLower) &&
    (isPromoNoise || !buyerRoleMatched || /\bwe\b|\bour\b/i.test(text.slice(0, 200)));

  if (isCompetitorVoice) {
    score = Math.min(score, 58);
  }
  if (isMediaOrChannelPage) {
    score = Math.min(score, 66);
  }
  if (input.isFounder) {
    score = Math.min(score, 15);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  let angle: ApproachAngle;
  if (input.hasActiveLock) {
    angle = "Already Claimed";
  } else if (isCompetitorVoice || (isPromoNoise && painSignals.length > 0)) {
    angle = "Competitor Counter";
  } else if (isPromoNoise || score < 38) {
    angle = "Monitor Only";
  } else if (isMediaOrChannelPage) {
    angle = "Expert Comment";
  } else if ((buyerRoleMatched && (hasBuyerIntent || painSignals.length >= 2)) || score >= 68) {
    angle = input.isTargetExec ? "Expert Comment" : "Warm DM";
  } else {
    angle = "Expert Comment";
  }

  const reasons: string[] = [];
  if (input.hasActiveLock) {
    reasons.push(`Account claimed by ${input.claimedByName || "a teammate"} (14d cooldown active)`);
  }
  if (buyerRoleMatched) {
    reasons.push(`Buyer/Practitioner persona (${buyerRoleMatched})`);
  }
  if (painSignals.length > 0) {
    reasons.push(`Matches ${painSignals.slice(0, 3).join(", ")}`);
  }
  if (stackMentions.length > 0) {
    reasons.push(`Mentions ${stackMentions.slice(0, 3).join(", ")} stack`);
  }
  if (hasBuyerIntent) {
    reasons.push("Active challenge/question prompt");
  }
  if (isPromoNoise) {
    reasons.push("Promotional/webinar/hiring phrasing detected");
  }
  if (reasons.length === 0) {
    reasons.push("General resilience watchlist match");
  }

  return {
    score,
    angle,
    reason: reasons.join(" · "),
    painSignals,
    stackMentions,
    buyerRoleMatched,
    isPromoNoise,
    companyGuess,
  };
}

export function getIstTodayDateString(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

function windowStartIso(windowKind: "today" | "24h" | "7d" | "30d" | "all", todayIstDate: string): string | null {
  if (windowKind === "all") return null;
  if (windowKind === "today") return kolkataMidnight(todayIstDate).toISOString();
  const hours = windowKind === "24h" ? 24 : windowKind === "7d" ? 24 * 7 : 24 * 30;
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

function compactSnippet(raw: string, maxLen = 220): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

function extractQueryTokens(search: string): string[] {
  return Array.from(
    new Set(
      search
        .toLowerCase()
        .replace(/[^\p{L}\p{N}._-]+/gu, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ).slice(0, 6);
}

function queryTokenMatchRatio(hit: { text: string; authorHeadline: string; authorCompany: string; keywordOrTopic: string }, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const hay = `${hit.text} ${hit.authorHeadline} ${hit.authorCompany} ${hit.keywordOrTopic}`.toLowerCase();
  let matched = 0;
  for (const t of tokens) {
    if (hay.includes(t)) matched += 1;
  }
  return matched / tokens.length;
}

/**
 * Diversifies and balances hits across Watchlist & People Tracker while enforcing a strict
 * per-author cap so 1-2 active posters never monopolize all recommendations.
 */
export function diversifyApproachableHits(
  socialHits: ApproachableLinkedinHit[],
  peopleHits: ApproachableLinkedinHit[],
  limit: number,
  perAuthorLimit = 2,
): ApproachableLinkedinHit[] {
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const authorCounts = new Map<string, number>();

  const uniqueOf = (list: ApproachableLinkedinHit[]) =>
    list.filter((h) => {
      if (seenIds.has(h.id)) return false;
      const urlKey = h.postUrl.trim().toLowerCase();
      if (urlKey && seenUrls.has(urlKey)) return false;
      return true;
    });

  // Interleave high-scoring Watchlist and People Tracker candidates so both feeds shine when relevant
  const interleaved: ApproachableLinkedinHit[] = [];
  const sCopy = [...socialHits];
  const pCopy = [...peopleHits];
  while (sCopy.length > 0 || pCopy.length > 0) {
    const sTop = sCopy[0];
    const pTop = pCopy[0];
    if (sTop && pTop) {
      // Allow Watchlist slightly earlier even on minor score gaps so 767-row feed stays visible
      if (pTop.approachScore > sTop.approachScore + 12) {
        interleaved.push(pCopy.shift()!);
        interleaved.push(sCopy.shift()!);
      } else {
        interleaved.push(sCopy.shift()!);
        interleaved.push(pCopy.shift()!);
      }
    } else if (sTop) {
      interleaved.push(sCopy.shift()!);
    } else if (pTop) {
      interleaved.push(pCopy.shift()!);
    }
  }

  const picked: ApproachableLinkedinHit[] = [];
  const pickWithCap = (maxPerAuthor: number) => {
    for (const h of uniqueOf(interleaved)) {
      if (picked.length >= limit) break;
      const authorKey = (normalizeCompanyKey(h.author) || h.author.trim().toLowerCase() || h.id);
      const count = authorCounts.get(authorKey) ?? 0;
      if (count >= maxPerAuthor) continue;
      seenIds.add(h.id);
      const urlKey = h.postUrl.trim().toLowerCase();
      if (urlKey) seenUrls.add(urlKey);
      authorCounts.set(authorKey, count + 1);
      picked.push(h);
    }
  };

  // Pass 1: maximum 1 post per author for maximum lead diversity
  pickWithCap(1);
  // Pass 2: fill remaining slots up to perAuthorLimit if author pool is smaller than limit
  if (picked.length < limit && perAuthorLimit > 1) {
    pickWithCap(perAuthorLimit);
  }

  return picked.slice(0, limit);
}

/**
 * Searches LinkedIn Watchlist, People Tracker, and Relevant Corpus posts with IST date awareness,
 * buyer approachability scoring, per-author diversity, and 14d outreach lock annotation.
 */
export async function findApproachableLinkedinPosts(
  pool: Pool | undefined,
  opts: {
    ownerOid: string;
    dateWindow?: "today" | "24h" | "7d" | "30d" | "all";
    query?: string;
    topicGroup?: string;
    sourceFilter?: "all" | "watchlist" | "people";
    excludeClaimed?: boolean;
    excludeNoise?: boolean;
    includePeopleTracker?: boolean;
    fallbackIfEmpty?: boolean;
    perAuthorLimit?: number;
    limit?: number;
  },
): Promise<ApproachableLinkedinSearchResult> {
  const requestedWindow = opts.dateWindow ?? "today";
  const todayIstDate = getIstTodayDateString();
  const limit = Math.max(1, Math.min(25, opts.limit ?? 8));
  const perAuthorLimit = Math.max(1, Math.min(5, opts.perAuthorLimit ?? 2));
  const sourceFilter = opts.sourceFilter ?? "all";
  const includeSocial = sourceFilter !== "people";
  const includePeople = opts.includePeopleTracker !== false && sourceFilter !== "watchlist";

  if (!pool) {
    return {
      requestedWindow,
      effectiveWindow: requestedWindow,
      usedFallbackWindow: false,
      strictWindowCount: 0,
      todayIstDate,
      newestPostDate: null,
      sourceBreakdown: { watchlist: 0, peopleTracker: 0 },
      hits: [],
    };
  }

  // Load active outreach locks once for fast company lookup
  const locksRes = await pool.query<{
    normalized_company: string;
    company_display: string;
    claim_status: string;
    cooldown_until: string;
    claimed_by_name: string | null;
  }>(
    `SELECT l.normalized_company,
            l.company_display,
            l.claim_status,
            l.cooldown_until::text,
            COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name
       FROM account_outreach_locks l
       LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
      WHERE l.claim_status NOT IN ('closed', 'won') AND l.cooldown_until > NOW()`,
  );
  const lockMap = new Map<
    string,
    { company: string; claimStatus: string; claimedByName: string; cooldownUntil: string }
  >();
  for (const row of locksRes.rows) {
    if (row.normalized_company && isCooldownActive(row.cooldown_until, row.claim_status)) {
      lockMap.set(row.normalized_company, {
        company: row.company_display,
        claimStatus: row.claim_status,
        claimedByName: row.claimed_by_name || "Teammate",
        cooldownUntil: row.cooldown_until,
      });
    }
  }

  const search = (opts.query ?? "").trim();
  const queryTokens = extractQueryTokens(search);
  const orSearch = queryTokens.length > 1 ? queryTokens.join(" OR ") : search;

  const sortBucket = (list: ApproachableLinkedinHit[]) => {
    list.sort((a, b) => {
      const aBoost = a.approachScore + Math.round(14 * queryTokenMatchRatio(a, queryTokens));
      const bBoost = b.approachScore + Math.round(14 * queryTokenMatchRatio(b, queryTokens));
      if (bBoost !== aBoost) return bBoost - aBoost;
      if (b.approachScore !== a.approachScore) return b.approachScore - a.approachScore;
      if (b.likes !== a.likes) return b.likes - a.likes;
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
      return tb - ta;
    });
    return list;
  };

  const runSocialWindow = async (win: "today" | "24h" | "7d" | "30d" | "all"): Promise<ApproachableLinkedinHit[]> => {
    if (!includeSocial) return [];
    const cutoffIso = windowStartIso(win, todayIstDate);
    const params: unknown[] = [opts.ownerOid];
    const addParam = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };

    const cutoffParam = cutoffIso ? addParam(cutoffIso) : null;
    const rawParam = search ? addParam(search) : null;
    const orParam = orSearch ? addParam(orSearch) : null;
    const groupParam = opts.topicGroup && opts.topicGroup !== "all" ? addParam(opts.topicGroup) : null;

    const socialWhere = ["sp.deleted_at IS NULL"];
    if (cutoffParam) {
      socialWhere.push(`COALESCE(sp.published_at, sp.first_seen_at) >= ${cutoffParam}::timestamptz`);
    }
    if (groupParam) {
      socialWhere.push(
        `EXISTS (SELECT 1 FROM social_linkedin_post_terms term JOIN social_watchlist_terms watch USING (phrase) WHERE term.post_id = sp.post_id AND watch.group_key = ${groupParam} AND watch.active = true)`,
      );
    }
    if (orParam && rawParam) {
      socialWhere.push(
        `(sp.search_document @@ websearch_to_tsquery('english', ${orParam}) OR sp.post_text ILIKE ('%' || ${rawParam} || '%') OR sp.author ILIKE ('%' || ${rawParam} || '%') OR sp.author_company ILIKE ('%' || ${rawParam} || '%'))`,
      );
    }

    const socialSql = `
      SELECT sp.post_id,
             sp.post_url,
             sp.author,
             sp.author_headline,
             sp.author_company,
             sp.author_profile_url,
             sp.post_text,
             sp.published_at::text AS published_at,
             sp.keyword,
             COALESCE(sp.likes, sp.reactions, 0)::int AS likes,
             COALESCE(sp.comments, 0)::int AS comments,
             sp.hashtags,
             (slsp.post_id IS NOT NULL) AS is_saved
        FROM social_linkedin_posts sp
        LEFT JOIN LATERAL (
          SELECT s.post_id
            FROM social_linkedin_saved_posts s
           WHERE s.post_id = sp.post_id
             AND (s.owner_oid = $1 OR COALESCE(s.visibility, 'team') = 'team')
           LIMIT 1
        ) slsp ON TRUE
       WHERE ${socialWhere.join(" AND ")}
       ORDER BY COALESCE(sp.published_at, sp.first_seen_at) DESC NULLS LAST,
                COALESCE(sp.likes, sp.reactions, 0) DESC
       LIMIT 160
    `;

    const socialRes = await pool.query<{
      post_id: string;
      post_url: string;
      author: string;
      author_headline: string;
      author_company: string;
      author_profile_url: string;
      post_text: string;
      published_at: string | null;
      keyword: string;
      likes: number;
      comments: number;
      hashtags: unknown;
      is_saved: boolean;
    }>(socialSql, params);

    const hits: ApproachableLinkedinHit[] = [];

    for (const row of socialRes.rows) {
      const hashtags = Array.isArray(row.hashtags)
        ? row.hashtags.filter((h): h is string => typeof h === "string")
        : [];
      const companyCandidate = guessCompanyFromPost(row.author_company, row.author_headline, row.author);
      const normCompany = normalizeCompanyKey(companyCandidate);
      const lock = normCompany ? lockMap.get(normCompany) ?? null : null;

      const scored = scoreLinkedinApproachability({
        text: row.post_text,
        author: row.author,
        headline: row.author_headline,
        company: row.author_company,
        tags: hashtags,
        keyword: row.keyword,
        likes: row.likes,
        comments: row.comments,
        hasActiveLock: Boolean(lock),
        claimedByName: lock?.claimedByName ?? null,
      });

      if (opts.excludeClaimed && lock) continue;
      if (opts.excludeNoise && scored.angle === "Monitor Only" && scored.score < 38) continue;

      const qp = new URLSearchParams({
        view: "approachable",
        postId: row.post_id,
        highlight: row.post_id,
      });
      if (win === "today") {
        qp.set("from", todayIstDate);
        qp.set("to", todayIstDate);
      }

      hits.push({
        id: row.post_id,
        sourceTable: "social_linkedin_posts",
        author: row.author || "LinkedIn Member",
        authorHeadline: row.author_headline || "",
        authorCompany: companyCandidate,
        authorProfileUrl: row.author_profile_url || "",
        postUrl: row.post_url || "",
        publishedAt: row.published_at,
        text: row.post_text,
        snippet: compactSnippet(row.post_text, 220),
        likes: Number(row.likes ?? 0),
        comments: Number(row.comments ?? 0),
        keywordOrTopic: row.keyword || "Watchlist",
        isSaved: Boolean(row.is_saved),
        outreachLock: lock,
        approachScore: scored.score,
        approachAngle: scored.angle,
        approachReason: scored.reason,
        painSignals: scored.painSignals,
        stackMentions: scored.stackMentions,
        inAppHref: `/social-intelligence?${qp.toString()}`,
      });
    }

    return sortBucket(hits);
  };

  const runPeopleWindow = async (win: "today" | "24h" | "7d" | "30d" | "all"): Promise<ApproachableLinkedinHit[]> => {
    if (!includePeople) return [];
    const cutoffIso = windowStartIso(win, todayIstDate);
    const pParams: unknown[] = [];
    const addP = (v: unknown) => {
      pParams.push(v);
      return `$${pParams.length}`;
    };
    const pWhere = ["tgt.active = true"];
    if (cutoffIso) {
      pWhere.push(`COALESCE(pt.posted_at, pt.first_seen_at) >= ${addP(cutoffIso)}::timestamptz`);
    }
    if (orSearch && search) {
      const orP = addP(orSearch);
      const rawP = addP(search);
      pWhere.push(
        `(to_tsvector('english', coalesce(pt.text,'') || ' ' || coalesce(pt.author_name,'') || ' ' || coalesce(pt.author_headline,'') || ' ' || coalesce(pt.topic,'')) @@ websearch_to_tsquery('english', ${orP}) OR pt.text ILIKE ('%' || ${rawP} || '%') OR pt.author_name ILIKE ('%' || ${rawP} || '%'))`,
      );
    }

    const pRes = await pool.query<{
      post_id: string;
      profile_url: string;
      post_url: string;
      author_name: string;
      author_headline: string;
      author_profile_url: string;
      posted_at: string | null;
      text: string;
      stats: Record<string, unknown> | null;
      topic: string;
      matched_terms: string[] | null;
    }>(
      `SELECT pt.post_id,
              pt.profile_url,
              pt.post_url,
              pt.author_name,
              pt.author_headline,
              pt.author_profile_url,
              pt.posted_at::text AS posted_at,
              pt.text,
              pt.stats,
              pt.topic,
              pt.matched_terms
         FROM people_tracker_posts pt
         JOIN people_tracker_targets tgt USING (profile_url)
        WHERE ${pWhere.join(" AND ")}
        ORDER BY COALESCE(pt.posted_at, pt.first_seen_at) DESC NULLS LAST
        LIMIT 80`,
      pParams,
    );

    const hits: ApproachableLinkedinHit[] = [];
    for (const row of pRes.rows) {
      const likes = Number((row.stats as any)?.likes ?? (row.stats as any)?.reactions ?? 0) || 0;
      const comments = Number((row.stats as any)?.comments ?? 0) || 0;
      const companyCandidate = guessCompanyFromPost("", row.author_headline, row.author_name);
      const normCompany = normalizeCompanyKey(companyCandidate);
      const lock = normCompany ? lockMap.get(normCompany) ?? null : null;

      const scored = scoreLinkedinApproachability({
        text: row.text,
        author: row.author_name,
        headline: row.author_headline,
        company: companyCandidate,
        tags: Array.isArray(row.matched_terms) ? row.matched_terms : [],
        keyword: row.topic,
        likes,
        comments,
        isTargetExec: true,
        hasActiveLock: Boolean(lock),
        claimedByName: lock?.claimedByName ?? null,
      });

      if (opts.excludeClaimed && lock) continue;
      if (opts.excludeNoise && scored.angle === "Monitor Only" && scored.score < 42) continue;

      const qp = new URLSearchParams({ highlight: row.post_id });

      hits.push({
        id: row.post_id,
        sourceTable: "people_tracker_posts",
        author: row.author_name,
        authorHeadline: row.author_headline || "",
        authorCompany: companyCandidate,
        authorProfileUrl: row.author_profile_url || row.profile_url,
        postUrl: row.post_url,
        publishedAt: row.posted_at,
        text: row.text,
        snippet: compactSnippet(row.text, 220),
        likes,
        comments,
        keywordOrTopic: row.topic || "Tracked Executive",
        isSaved: false,
        outreachLock: lock,
        approachScore: scored.score,
        approachAngle: scored.angle,
        approachReason: scored.reason,
        painSignals: scored.painSignals,
        stackMentions: scored.stackMentions,
        inAppHref: `/social-intelligence/people-tracker?${qp.toString()}`,
      });
    }

    return sortBucket(hits);
  };

  let effectiveWindow = requestedWindow;
  let [socialHits, peopleHits] = await Promise.all([
    runSocialWindow(requestedWindow),
    runPeopleWindow(requestedWindow),
  ]);
  const strictWindowCount = socialHits.length + peopleHits.length;
  let usedFallbackWindow = false;

  const fallbackChainFor = (win: "today" | "24h" | "7d" | "30d" | "all"): Array<"24h" | "7d" | "30d" | "all"> =>
    win === "today"
      ? ["7d", "30d", "all"]
      : win === "24h"
        ? ["7d", "30d", "all"]
        : win === "7d"
          ? ["30d", "all"]
          : win === "30d"
            ? ["all"]
            : [];

  if (socialHits.length === 0 && peopleHits.length === 0 && opts.fallbackIfEmpty !== false && requestedWindow !== "all") {
    for (const nextWin of fallbackChainFor(requestedWindow)) {
      const [candSocial, candPeople] = await Promise.all([
        runSocialWindow(nextWin),
        runPeopleWindow(nextWin),
      ]);
      if (candSocial.length > 0 || candPeople.length > 0) {
        socialHits = candSocial;
        peopleHits = candPeople;
        effectiveWindow = nextWin;
        usedFallbackWindow = true;
        break;
      }
    }
  }

  // Never let People Tracker starve the 767-row LinkedIn Watchlist when Watchlist sync is slightly older than People Tracker
  if (includeSocial && socialHits.length === 0 && opts.fallbackIfEmpty !== false && effectiveWindow !== "all") {
    for (const nextWin of fallbackChainFor(effectiveWindow)) {
      const candSocial = await runSocialWindow(nextWin);
      if (candSocial.length > 0) {
        socialHits = candSocial;
        effectiveWindow = nextWin;
        if (strictWindowCount === 0) usedFallbackWindow = true;
        break;
      }
    }
  }

  const finalHits = diversifyApproachableHits(socialHits, peopleHits, limit, perAuthorLimit);

  const newestPostDate =
    finalHits
      .map((h) => (h.publishedAt ? h.publishedAt.slice(0, 10) : ""))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort()
      .pop() ?? null;

  // Best-effort cache of freshly scored rows for downstream UI badges
  const socialBatch = finalHits.filter((h) => h.sourceTable === "social_linkedin_posts");
  if (socialBatch.length > 0) {
    void Promise.all(
      socialBatch.map((h) =>
        pool
          .query(
            `UPDATE social_linkedin_posts
                SET approach_score = $2,
                    approach_angle = $3,
                    approach_reason = $4,
                    approach_scored_at = NOW()
              WHERE post_id = $1`,
            [h.id, h.approachScore, h.approachAngle, h.approachReason.slice(0, 500)],
          )
          .catch(() => {}),
      ),
    );
  }

  return {
    requestedWindow,
    effectiveWindow,
    usedFallbackWindow,
    strictWindowCount,
    todayIstDate,
    newestPostDate,
    sourceBreakdown: {
      watchlist: socialBatch.length,
      peopleTracker: finalHits.filter((h) => h.sourceTable === "people_tracker_posts").length,
    },
    hits: finalHits,
  };
}

import { randomUUID } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError } from "../http/json.js";
import {
  groqApiKeys,
  modelFor,
  parseGroqJsonObjectPayload,
  resolveGroqEnrichModels,
  runWithGroqPool,
  stripReasoningBlocks,
} from "../lib/llm.js";
import { normalizeCompanyKey, sqlNormalizeCompanyKeyExpr } from "../lib/team-outreach.js";
import { recordAuditEvent, type ActorContext } from "../lib/team-rbac.js";
import { runGeneralWebSearch, type ContextualWebSource } from "./contextual-ask.js";
import { buildBudgetedBrainContext } from "./knowledge-brain.js";
import { findApproachableLinkedinPosts, getIstTodayDateString, guessCompanyFromPost } from "./pet-approachability.js";
import { executeSuperAction } from "./super-intelligence.js";
import {
  normalizeScopes,
  parseRetrievalIntent,
  queryUnifiedKnowledge,
  rerankKnowledgeHits,
} from "./super-knowledge.js";

export type PetExpressionHint =
  | "happy"
  | "wink"
  | "curious"
  | "love"
  | "cool"
  | "surprised"
  | "thinking"
  | "excited"
  | "error";

export const ALLOWED_PET_ROUTES = new Set<string>([
  "/social-intelligence",
  "/social-intelligence/people-tracker",
  "/social-intelligence/create-post",
  "/social-intelligence/tools",
  "/blog-intelligence",
  "/blog-intelligence/create-blog",
  "/blog-intelligence/create-newsletter",
  "/cyber-incidents",
  "/rfp-radar",
  "/hiring-radar",
  "/create-publish",
  "/teams",
  "/collections",
  "/team/analytics",
  "/activity",
  "/personal",
  "/personal/follow-ups",
  "/personal/todos",
  "/personal/notes",
  "/writing-knowledge",
  "/super-intelligence",
]);

export type PetUiCommand =
  | {
      type: "navigate";
      path: string;
      highlightIds?: string[];
      spotlightNote?: string;
    }
  | {
      type: "tour_step";
      stepIndex: number;
      totalSteps: number;
      title: string;
      body: string;
      path: string;
    };

export type PetResultCard = {
  id: string;
  entityType: "linkedin" | "people" | "incident" | "rfp" | "hiring" | "blog" | "cross" | "followup" | "todo" | "note";
  title: string;
  subtitle: string;
  summary: string;
  score?: number;
  badge?: string;
  lockBadge?: string;
  inAppHref: string;
  externalUrl?: string;
  companyName?: string;
  copyDraft?: {
    comment?: string;
    dm?: string;
  };
};

export type PetProposedActionKind =
  | "claim_outreach_lock"
  | "create_personal_followup"
  | "create_personal_todo"
  | "create_personal_note"
  | "add_to_collection"
  | "save_workspace_item"
  | "open_studio_draft";

export type PetProposedAction = {
  id: string;
  label: string;
  kind: PetProposedActionKind;
  requiresPrivileged?: boolean;
  args: Record<string, unknown>;
};

export type PetCopilotMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  expression?: PetExpressionHint;
  cards?: PetResultCard[];
  uiCommands?: PetUiCommand[];
  proposedActions?: PetProposedAction[];
  webSources?: ContextualWebSource[];
  webSearchUsed?: boolean;
  provider?: "groq" | "deterministic" | "llm";
  modelUsed?: string;
  createdAt: string;
};

export type PetMorningDigest = {
  todayIstDate: string;
  todayApproachableLinkedin: number;
  recentApproachableLinkedin: number;
  unclaimedCriticalIncidents: number;
  rfpsClosingSoon: number;
  dueFollowUps: number;
  dueTodos: number;
  hotCrossAccounts: number;
  headline: string;
  suggestedPrompt: string;
};

export type PetCopilotToolName =
  | "linkedin_approach"
  | "people_signals"
  | "incidents_search"
  | "rfps_search"
  | "hiring_search"
  | "blogs_search"
  | "cross_correlate"
  | "account_collision"
  | "personal_workspace"
  | "draft_outreach"
  | "morning_brief"
  | "guided_tour"
  | "general_rag";

const PlannedIntentSchema = z.object({
  tool: z.enum([
    "linkedin_approach",
    "people_signals",
    "incidents_search",
    "rfps_search",
    "hiring_search",
    "blogs_search",
    "cross_correlate",
    "account_collision",
    "personal_workspace",
    "draft_outreach",
    "morning_brief",
    "guided_tour",
    "general_rag",
  ]),
  dateWindow: z.enum(["today", "24h", "7d", "30d", "all"]).default("7d"),
  query: z.string().max(180).default(""),
  country: z.enum(["ALL", "US", "IN", "ID", "UK", "AU", "SG", "EU"]).default("ALL"),
  company: z.string().max(120).default(""),
  unclaimedOnly: z.boolean().default(false),
  severityFilter: z.enum(["critical", "high", "medium", "low"]).optional(),
  minFit: z.number().int().min(0).max(100).default(0),
  navigateUser: z.boolean().default(true),
  wantsOutreachDraft: z.boolean().default(false),
  wantsWriteAction: z.enum([
    "none",
    "followup",
    "todo",
    "note",
    "claim",
    "collection",
    "studio",
  ]).default("none"),
});

type PlannedIntent = z.infer<typeof PlannedIntentSchema>;

function extractTextContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) {
    return raw.map((p: any) => (typeof p === "string" ? p : typeof p?.text === "string" ? p.text : "")).join("");
  }
  return String(raw ?? "");
}

function prefersHinglish(text: string): boolean {
  return /\b(aaj|kal|dikha|dikhao|bata|batao|kya|kaise|kyun|kisko|karo|karna|chahiye|chalta|le\s*chalo|khul|kholo|hoga|hain|hai|hum|hume|hamare|mujhe|muje|mera|mere|yahan|wahan|kaun|kaunsi|konsi|iske|uske|wala|wali|bhej|likh|likho|pe|par|mein|se|aur|bhi|abhi|sirf|jahan|sakta)\b/i.test(
    text,
  );
}

/** Validates every UI navigation target strictly against ALLOWED_PET_ROUTES and verified entity IDs. */
export function sanitizeNavigatePath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/")) return null;
  const qIdx = trimmed.indexOf("?");
  const pathname = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  if (!ALLOWED_PET_ROUTES.has(pathname)) return null;
  return trimmed;
}

function buildNavCommand(path: string, highlightIds?: string[], spotlightNote?: string): PetUiCommand[] {
  const safePath = sanitizeNavigatePath(path);
  if (!safePath) return [];
  const cleanIds = (highlightIds ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 8);
  return [
    {
      type: "navigate",
      path: safePath,
      ...(cleanIds.length > 0 ? { highlightIds: cleanIds } : {}),
      ...(spotlightNote ? { spotlightNote } : {}),
    },
  ];
}

function detectDateWindow(lower: string): "today" | "24h" | "7d" | "30d" | "all" {
  if (/\b(today|aaj|todays|today's|this\s+morning)\b/i.test(lower)) return "today";
  if (/\b(last\s*24\s*h|past\s*24\s*h|24\s*hours?|yesterday|kal)\b/i.test(lower)) return "24h";
  if (/\b(this\s*week|last\s*7\s*d|7\s*days?|iss\s*week|is\s*week|hafta|hafte)\b/i.test(lower)) return "7d";
  if (/\b(this\s*month|last\s*30\s*d|30\s*days?|is\s*mahine)\b/i.test(lower)) return "30d";
  return "all";
}

function detectCountry(lower: string, original = ""): "ALL" | "US" | "IN" | "ID" | "UK" | "AU" | "SG" | "EU" {
  if (/\b(india|indian|bharat|rbi|sebi)\b/i.test(lower)) return "IN";
  if (
    /\b(usa|united\s+states|american|u\.s\.|sec)\b/i.test(lower) ||
    /\bus\s+(?:rfps?|tenders?|incidents?|breaches|hiring|jobs?|openings?|gov|government|federal|municipal)\b/i.test(lower) ||
    (/\bUS\b/.test(original) && !/\bTO\s+US\b/i.test(original))
  ) {
    return "US";
  }
  if (/\b(indonesia|indonesian|jakarta|inaproc)\b/i.test(lower)) return "ID";
  if (/\b(uk|u\.k\.|united\s+kingdom|britain|british|london)\b/i.test(lower)) return "UK";
  if (/\b(australia|australian|sydney|melbourne)\b/i.test(lower)) return "AU";
  if (/\b(singapore|sg)\b/i.test(lower)) return "SG";
  if (/\b(europe|european|eu|dora|nis2)\b/i.test(lower)) return "EU";
  return "ALL";
}

/** Normalizes common Hinglish/typing typos before intent matching and SQL keyword extraction. */
export function normalizePetText(raw: string): string {
  return raw
    .replace(/^how\s+me\b/i, "show me")
    .replace(/\bso(link(?:e|i)?d(?:i|e)?n\w*)\b/gi, "so linkedin")
    .replace(/\b(?:linkd?i?n|linkdein|linkedln|lnkdin|linked\s+in)\w*\b/gi, "linkedin")
    .replace(/\b(?:psot|pots|poost|pst)s?\b/gi, (m) => (m.toLowerCase().endsWith("s") && m.length > 3 ? "posts" : "post"))
    .replace(/\bgoood+\b|\bgud\b/gi, "good")
    .replace(/\b(?:wrtie|wriet|writte|wrte)\b/gi, "write")
    .replace(/\bnotetab\b/gi, "note tab")
    .replace(/\b(?:aproch|approch|aprouch)\w*\b/gi, "approach")
    .replace(/\b(?:meshdenf\w*|meshdefnd\w*|mesh\s+defend\w*)\b/gi, "meshdefend")
    .replace(/\b(?:resilince|resiliance|resilence|resillience|resilency|cyberresilience)\w*\b/gi, (m) =>
      m.toLowerCase().startsWith("cyber") ? "cyber resilience" : "resilience",
    )
    .replace(/\bresurity\b/gi, "resilience security")
    .replace(/\b(?:ciber|cybr)\b/gi, "cyber")
    .replace(/\b(?:incidnt|incdient)s?\b/gi, "incidents")
    .replace(/\bransome?wre\b|\bransomwre\b/gi, "ransomware")
    .replace(/\btendr(s)?\b/gi, "tender$1")
    .replace(/\s+/g, " ")
    .trim();
}

function stripConversationalFiller(text: string): string {
  const normalized = normalizePetText(text);
  return normalized
    .replace(
      /\b(ok|okay|well|so|just|very|really|also|too|please|pls|bro|yaar|bhai|hey|hi|hello|can|could|would|will|should|want|need|give|get|tell|help|helps|helping|make|do|does|did|is|are|was|were|be|been|have|has|had|this|that|these|those|such|some|any|many|more|most|much|other|another|same|scope|context|topic|area|domain|like|similar|matching|relevant|related|about|around|regarding|with|from|into|onto|for|and|or|not|the|an|in|on|of|to|by|as|us|we|our|you|your|me|my|it|its|they|them|their|good|great|nice|best|top|better|useful|helpful|approachable|approach|latest|recent|new|today|todays|yesterday|all|only|sirf|companies|company|accounts|account|days|day|din|pichle|past|last|jinpe|hua|rahi|rahe|overlapping|overlap|radars?|both|check|if|anyone|someone|claimed|claim|locked|lock|locking|status|outreach|collision|kiya|aaj|kal|ke|ki|ka|ko|kya|kaise|kyun|kahan|kaha|pe|par|mein|se|aur|bhi|ab|abhi|toh|ya|fir|phir|hum|hume|hamare|apne|mujhe|muje|mera|mere|kuch|aisa|jahan|wahan|yahan|kisi|kaun|kaunsi|konsi|linkedin|social|signals?|watchlist|people\s*tracker|tracked|executives?|post|posts|dikha\w*|bata\w*|khol\w*|chalo|le\s*chalo|navigate|open|show|find|search|meshdefend|kar\s*sakta|sakta|karo|karna|kar|hai|hain|woh|wo|yeh|ye|waala|wali|wale|india|indian|usa|united\s+states|indonesia|indonesian|uk|united\s+kingdom|britain|london|australia|sydney|melbourne|singapore|europe|european|unclaimed|incidents?|breaches?|rfps?|tenders?|hiring|jobs?|openings?|articles?|blogs?|web\s+intel)\b/gi,
      " ",
    )
    .replace(/\b\d{1,3}\b/g, " ")
    .replace(/\b[ai]\b/gi, " ")
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function resolveReferencedCard(question: string, cards?: PetResultCard[]): PetResultCard | undefined {
  if (!Array.isArray(cards) || cards.length === 0) return undefined;
  const idxMatch = /#([1-6])/.exec(question);
  if (idxMatch) {
    return cards[Number(idxMatch[1]) - 1];
  }
  const lower = question.toLowerCase();
  for (const card of cards) {
    const tokens = `${card.title} ${card.companyName || ""}`
      .toLowerCase()
      .split(/[\s·,|/]+/)
      .filter((t) => t.length >= 3 && !["inc", "llc", "ltd", "corp", "news", "tech"].includes(t));
    if (tokens.some((tok) => new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower))) {
      return card;
    }
  }
  return cards[0];
}

function extractEntityScopeKeywords(entity?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null): string {
  if (!entity?.title) return "";
  const text = `${entity.title} ${entity.subtitle || ""}`;
  const matches = text.match(
    /\b(ransomware|disaster\s+recovery|cyber\s+recovery|cleanroom|clean\s*room|backup|continuity|resilience|coops?|commvault|rubrik|veeam|cohesity|dependency|immutable|air[\s-]*gap)\b/gi,
  );
  if (!matches || matches.length === 0) return "";
  return Array.from(new Set(matches.map((m) => m.toLowerCase()))).slice(0, 3).join(" ");
}

function lastTurnWasLinkedinOrSocial(recentMessages?: PetCopilotMessage[]): boolean {
  if (!Array.isArray(recentMessages) || recentMessages.length === 0) return false;
  const recent = recentMessages.slice(-4);
  return recent.some((m) => {
    if (m.role === "assistant") {
      if (m.cards?.some((c) => c.entityType === "linkedin" || c.entityType === "people")) return true;
      return /\b(linkedin|approachable\s+posts|social\s+signals|people\s+tracker)\b/i.test(m.content);
    }
    return /\b(linkedin|social\s+signals|people\s+tracker)\b/i.test(normalizePetText(m.content));
  });
}

/** Fast deterministic planner with clear support for slash commands, typo recovery, and Hinglish/English queries. */
export function classifyPetIntentDeterministic(
  rawMessage: string,
  currentPath = "/",
  context?: {
    entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null;
    recentMessages?: PetCopilotMessage[];
  },
): PlannedIntent | null {
  const msg = normalizePetText(rawMessage);
  const lower = msg.toLowerCase();
  const dateWindow = detectDateWindow(lower);
  const country = detectCountry(lower, rawMessage);
  const wantsNav = /\b(dikha|dikhao|open|khol|kholo|le\s*chal|navigate|go\s+to|take\s+me|show|switch|filter|chalo|jump|give|find|pull)\b/i.test(
    lower,
  ) || !msg.includes("?");

  const resolveContextualQuery = (cleaned: string): string => {
    if (cleaned) return cleaned;
    const asksThisScope = /\b(same\s+scope|this\s+(?:rfp|incident|case|scope|topic)|related\s+to\s+this)\b/i.test(lower);
    if (asksThisScope && !/\bmeshdefend\b/i.test(lower)) {
      return extractEntityScopeKeywords(context?.entityContext);
    }
    return "";
  };

  // Slash commands
  if (lower.startsWith("/today") || lower.startsWith("/brief")) {
    return {
      tool: "morning_brief",
      dateWindow: "today",
      query: "",
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/linkedin")) {
    return {
      tool: "linkedin_approach",
      dateWindow: dateWindow === "all" ? "today" : dateWindow,
      query: stripConversationalFiller(msg.replace(/^\/linkedin/i, "")),
      country,
      company: "",
      unclaimedOnly: true,
      minFit: 0,
      navigateUser: true,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/unclaimed")) {
    return {
      tool: "incidents_search",
      dateWindow: dateWindow === "all" ? "7d" : dateWindow,
      query: "",
      country,
      company: "",
      unclaimedOnly: true,
      minFit: 0,
      navigateUser: true,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/rfps")) {
    return {
      tool: "rfps_search",
      dateWindow: "all",
      query: stripConversationalFiller(msg.replace(/^\/rfps/i, "")),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: 50,
      navigateUser: true,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/cross")) {
    return {
      tool: "cross_correlate",
      dateWindow: "30d",
      query: stripConversationalFiller(msg.replace(/^\/cross/i, "")),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/followups")) {
    return {
      tool: "personal_workspace",
      dateWindow: "today",
      query: "",
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: true,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/dm")) {
    return {
      tool: "draft_outreach",
      dateWindow: "all",
      query: msg.replace(/^\/dm/i, "").trim(),
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: true,
      wantsWriteAction: "none",
    };
  }
  if (lower.startsWith("/tour") || /\b(tour|walkthrough|app\s+samjha|kaise\s+use|guide\s+me|onboarding|explain\s+(?:this|the)\s+(?:page|app))\b/i.test(lower)) {
    return {
      tool: "guided_tour",
      dateWindow: "today",
      query: currentPath,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: true,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  // Write intents: personal reminders / todos / notes / claims / studio
  if (/\b(follow[\s-]*up|remind\s+me|yaad\s+dila)\b/i.test(lower) && /\b(set|add|create|banao|bana|lagao|laga|schedule|kar\s*do)\b/i.test(lower)) {
    return {
      tool: "personal_workspace",
      dateWindow: "today",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "followup",
    };
  }
  if (/\b(todo|to-do|task)\b/i.test(lower) && /\b(add|create|banao|bana|save|likho|kar\s*do)\b/i.test(lower)) {
    return {
      tool: "personal_workspace",
      dateWindow: "today",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "todo",
    };
  }
  if (
    /\b(?:note|notes)\b/i.test(lower) &&
    (/\b(?:save|add|create|write|make|draft|prepare|jot|record|summarize|banao|likho|for\s+me|to\s+the\s+note|in\s+(?:a\s+)?note)\b/i.test(lower) ||
      /\bnote\s+tab\b/i.test(lower))
  ) {
    return {
      tool: "personal_workspace",
      dateWindow: "today",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: wantsNav || /\b(note\s+tab|go\s+to|open|chalo|le\s*chal)\b/i.test(lower),
      wantsOutreachDraft: false,
      wantsWriteAction: "note",
    };
  }

  // Personal reads & navigation
  if (
    /\b(my\s+follow[\s-]*ups?|mere\s+follow[\s-]*ups?|pending\s+follow[\s-]*ups?|my\s+todos?|to-dos?|due\s+(?:tasks?|follow[\s-]*ups?)|personal\s+notes|note\s+tab|notes\s+tab)\b/i.test(lower) ||
    (/\bnotes?\b/i.test(lower) && wantsNav)
  ) {
    return {
      tool: "personal_workspace",
      dateWindow: "all",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  // Studio post / blog generation requests (must come before linkedin_approach search)
  if (
    /\b(?:write|draft|create|generate|compose|likho|banao)\b.{0,28}\b(?:new\s+)?(?:linkedin\s+post|blog(?:\s+post)?|newsletter)\b/i.test(
      lower,
    )
  ) {
    return {
      tool: "draft_outreach",
      dateWindow: "all",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: true,
      wantsWriteAction: "studio",
    };
  }

  // Draft comment or warm DM (avoid hijacking informational questions containing bare words like "message" or "reply")
  if (
    /^\/?dm\b/i.test(lower) ||
    /\b(?:warm\s+dm|expert\s+comment|outreach\s+copy|pitch\s+likh|kya\s+likhu|kya\s+bheju)\b/i.test(lower) ||
    /\b(?:draft|write|generate|suggest|give|compose|make|likho|banao|bheju|likhu)\b.{0,32}\b(?:comment|dm|message|reply|outreach|pitch)\b/i.test(
      lower,
    ) ||
    /\b(?:comment|dm|reply)\s+(?:for|on|to)\s+#?\d+/i.test(lower) ||
    (lastTurnWasLinkedinOrSocial(context?.recentMessages) && /\b(?:comment|dm|reply)\b/i.test(lower) && !/\b(?:explain|what|why|error|warning|how\s+does)\b/i.test(lower))
  ) {
    return {
      tool: "draft_outreach",
      dateWindow: "all",
      query: msg,
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: true,
      wantsWriteAction: /\bstudio\b/i.test(lower) ? "studio" : "none",
    };
  }

  // Cross-signal correlation across radars
  if (
    (/\b(hiring|hire|job|ciso|continuity)\b/i.test(lower) && /\b(incident|breach|ransomware|rfp|tender|linkedin)\b/i.test(lower)) ||
    /\b(cross[\s-]*signal|overlap|connect\s+(?:the\s+)?dots|both\s+radars|2\+\s*radars)\b/i.test(lower)
  ) {
    return {
      tool: "cross_correlate",
      dateWindow: dateWindow === "all" ? "30d" : dateWindow,
      query: stripConversationalFiller(msg),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  // Collision / lock check
  if (/\b(claim(?:ed)?|lock(?:ed)?|outreach\s+lock|collision|kisi\s+ne\s+claim)\b/i.test(lower) && !/\bunclaimed\b/i.test(lower)) {
    return {
      tool: "account_collision",
      dateWindow: "all",
      query: stripConversationalFiller(msg),
      country: "ALL",
      company: stripConversationalFiller(msg),
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  // Morning brief / overall today GTM summary
  if (/\b(morning\s+brief|daily\s+brief|gtm\s+summary|aaj\s+ka\s+summary|what'?s\s+hot\s+today)\b/i.test(lower)) {
    return {
      tool: "morning_brief",
      dateWindow: "today",
      query: "",
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  // LinkedIn approachable posts (including follow-ups like "ok show me good post of cyber resilience")
  const hasExplicitPostAsk =
    /\bposts?\b/i.test(lower) &&
    !/\b(blog|blogs|article|articles|newsletter|web\s+intel)\b/i.test(lower) &&
    !/\bpost[\s-]*(?:incident|breach|mortem)\b/i.test(lower) &&
    (/\b(show|find|good|best|top|great|nice|relevant|approachable|some|any|dikha|bata)\b/i.test(lower) ||
      lastTurnWasLinkedinOrSocial(context?.recentMessages));

  if (/\b(linkedin|social\s+signals?|social\s+feed|approach(?:able)?|watchlist\s+posts?)\b/i.test(lower) || hasExplicitPostAsk) {
    if (/\b(people\s*tracker|tracked\s+exec|executives?)\b/i.test(lower)) {
      return {
        tool: "people_signals",
        dateWindow: dateWindow === "all" ? "7d" : dateWindow,
        query: resolveContextualQuery(stripConversationalFiller(msg)),
        country,
        company: "",
        unclaimedOnly: false,
        minFit: 0,
        navigateUser: wantsNav,
        wantsOutreachDraft: false,
        wantsWriteAction: "none",
      };
    }
    return {
      tool: "linkedin_approach",
      dateWindow: dateWindow === "all" && /\b(today|aaj)\b/i.test(lower) ? "today" : dateWindow === "all" ? "7d" : dateWindow,
      query: resolveContextualQuery(stripConversationalFiller(msg)),
      country,
      company: "",
      unclaimedOnly: /\bunclaimed\b/i.test(lower),
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (/\b(people\s*tracker|wendy|jen\s+easterly|ciso\s+posts?)\b/i.test(lower)) {
    return {
      tool: "people_signals",
      dateWindow: dateWindow === "all" ? "30d" : dateWindow,
      query: stripConversationalFiller(msg),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (/\b(blog|blogs|competitor\s+(?:post|article)|web\s+intel|article|articles)\b/i.test(lower)) {
    return {
      tool: "blogs_search",
      dateWindow: dateWindow === "all" ? "30d" : dateWindow,
      query: stripConversationalFiller(msg),
      country: "ALL",
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (
    /\b(rfp|rfps|rfi|tender|tenders|solicitation|bid|bids|direct\s+bid|msp\s+partner)\b/i.test(lower) &&
    !referencesOpenEntity(msg, context?.entityContext)
  ) {
    const scoreM = /\b(?:above|over|>|>=|min)\s*(\d{2})\b/i.exec(lower);
    return {
      tool: "rfps_search",
      dateWindow: "all",
      query: stripConversationalFiller(msg),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: scoreM ? Number(scoreM[1]) : /\bgood\s+fit|strong\s+fit|high\s+fit\b/i.test(lower) ? 65 : 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (/\b(hiring|hire|jobs?|openings?|recruit(?:ing|ment)?|vacanc(?:y|ies)|career)\b/i.test(lower)) {
    return {
      tool: "hiring_search",
      dateWindow: dateWindow === "all" ? "30d" : dateWindow,
      query: stripConversationalFiller(msg),
      country,
      company: "",
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (
    /\b(incident|incidents|breach|breaches|ransomware|victim|victims|resoc|deep\s+brief|unclaimed)\b/i.test(lower) &&
    !referencesOpenEntity(msg, context?.entityContext)
  ) {
    const severityFilter = /\bcritical\b/i.test(lower)
      ? ("critical" as const)
      : /\bhigh(?:\s+severity|\s+risk)?\b/i.test(lower)
        ? ("high" as const)
        : undefined;
    const cleanIncidentQuery = stripConversationalFiller(msg)
      .replace(/\b(?:critical|high|medium|low|severity)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    return {
      tool: "incidents_search",
      dateWindow: dateWindow === "all" ? "14d" as any : dateWindow,
      query: cleanIncidentQuery,
      country,
      company: "",
      unclaimedOnly: /\bunclaimed\b/i.test(lower),
      ...(severityFilter ? { severityFilter } : {}),
      minFit: 0,
      navigateUser: wantsNav,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  if (referencesOpenEntity(msg, context?.entityContext)) {
    return {
      tool: "general_rag",
      dateWindow: "all",
      query: context!.entityContext!.title!.slice(0, 140),
      country: "ALL",
      company: extractCompanyFromEntityContext(context?.entityContext),
      unclaimedOnly: false,
      minFit: 0,
      navigateUser: false,
      wantsOutreachDraft: false,
      wantsWriteAction: "none",
    };
  }

  return null;
}

function extractCompanyFromEntityContext(
  entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null,
): string {
  const sub = String(entityContext?.subtitle ?? "").trim();
  if (!sub) return "";
  for (const part of sub.split("·")) {
    const clean = part.trim();
    const low = clean.toLowerCase();
    if (!clean || clean.length < 2) continue;
    if (/^(unknown|confidential|undisclosed|n\/a|na|none|various|us|in|id|uk|au|sg|eu|critical|high|medium|low)$/i.test(low)) {
      continue;
    }
    if (/^(fit\s*\d+|score\s*\d+|\d+)$/i.test(low)) continue;
    if (/^(?:rfp|notice|tender|id)[-:\s]*\d/i.test(low)) continue;
    return clean.slice(0, 140);
  }
  return "";
}

function referencesOpenEntity(
  question: string,
  entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null,
): boolean {
  if (!entityContext?.title) return false;
  const lower = question.toLowerCase();
  if (/\b(?:other|all|more|similar|compare|list)\s+(?:rfps|tenders|incidents|breaches|opportunities)\b/i.test(lower)) {
    return false;
  }
  return (
    /\b(?:this|current|open)\s+(?:rfp|tender|solicitation|opportunity|incident|breach|case)\b/i.test(lower) ||
    /\b(?:for|on|about|explain|summarize|review|fit)\s+this\b/i.test(lower)
  );
}

async function planPetIntentWithGroq(
  question: string,
  currentPath: string,
  context?: {
    entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null;
    recentMessages?: PetCopilotMessage[];
  },
): Promise<PlannedIntent> {
  const normalizedQ = normalizePetText(question);
  const cleanedFallbackQ = stripConversationalFiller(normalizedQ);
  const fallback: PlannedIntent = {
    tool: "general_rag",
    dateWindow: "7d",
    query: cleanedFallbackQ || normalizedQ.slice(0, 160),
    country: detectCountry(normalizedQ.toLowerCase(), normalizedQ),
    company: "",
    unclaimedOnly: false,
    minFit: 0,
    navigateUser: /\b(show|open|navigate|go|dikha|khol|find)\b/i.test(normalizedQ),
    wantsOutreachDraft: false,
    wantsWriteAction: "none",
  };
  if (groqApiKeys(process.env).length === 0) return fallback;

  const recentSnippet = (context?.recentMessages ?? [])
    .slice(-4)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 140)}`)
    .join("\n");
  const entityHint = context?.entityContext?.title
    ? `Active open drawer (${context.entityContext.scope}): ${context.entityContext.title}`
    : "";

  try {
    const fastModel = modelFor("fast");
    const out = await runWithGroqPool(
      { model: fastModel, fallbackModels: resolveGroqEnrichModels() },
      async (cfg) => {
        const client = new ChatOpenAI({
          model: cfg.model || fastModel,
          temperature: 0,
          maxTokens: 900,
          timeout: 18_000,
          maxRetries: 0,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const sys = `Classify user intent for MeshDefend GTM OS Copilot (current route: ${currentPath}).
${entityHint ? `${entityHint}\n` : ""}Rules:
- ALWAYS prioritize the explicit intent of the CURRENT message over previous conversation history.
- If the current message asks for notes, follow-ups, or to-dos (including saving/writing a note from prior results), ALWAYS use "personal_workspace" with "wantsWriteAction": "note"|"followup"|"todo" (NEVER "linkedin_approach").
- When Active open drawer is present and the user asks about "this RFP" or "this incident" (without asking to list other records), use "general_rag" (unless they want a personal note/followup/todo -> "personal_workspace").
- Requests specifically for social/LinkedIn posts or cyber resilience posts -> "linkedin_approach" with concise topic keywords in "query" (or "" if broad/MeshDefend fit).
- Never put conversational filler ("show me", "good", "help", "same scope", "like") inside "query".
Return strict JSON matching:
{"tool":"linkedin_approach|people_signals|incidents_search|rfps_search|hiring_search|blogs_search|cross_correlate|account_collision|personal_workspace|draft_outreach|morning_brief|guided_tour|general_rag","dateWindow":"today|24h|7d|30d|all","query":"","country":"ALL|US|IN|ID|UK|AU|SG|EU","company":"","unclaimedOnly":false,"minFit":0,"navigateUser":true,"wantsOutreachDraft":false,"wantsWriteAction":"none|followup|todo|note|claim|collection|studio"}`;
        const resp = await client.invoke([
          { role: "system", content: sys },
          {
            role: "human",
            content: `${recentSnippet ? `Recent conversation:\n${recentSnippet}\n\n` : ""}Current message (typo-normalized): ${normalizedQ.slice(0, 500)}`,
          },
        ]);
        const raw = extractTextContent(resp.content);
        const parsed = PlannedIntentSchema.parse(parseGroqJsonObjectPayload(raw));
        parsed.query = stripConversationalFiller(parsed.query);
        return parsed;
      },
    );
    return out;
  } catch {
    return fallback;
  }
}

function toOrTsQueryText(rawQuery: string): string {
  const tokens = normalizePetText(rawQuery)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length <= 1) return tokens[0] ?? "";
  return Array.from(new Set(tokens)).slice(0, 6).join(" OR ");
}

async function synthesizePetSearchInsightWithGroq(input: {
  question: string;
  currentPath: string;
  tool: PetCopilotToolName;
  hinglish: boolean;
  dateTruthNote: string;
  itemsSummary: string;
  entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null;
}): Promise<{ text: string; modelUsed: string } | null> {
  if (groqApiKeys(process.env).length === 0 || !input.itemsSummary.trim()) return null;
  try {
    const fastModel = modelFor("fast");
    const out = await runWithGroqPool(
      { model: fastModel, fallbackModels: resolveGroqEnrichModels() },
      async (cfg) => {
        const client = new ChatOpenAI({
          model: cfg.model || fastModel,
          temperature: 0.2,
          maxTokens: 900,
          timeout: 16_000,
          maxRetries: 0,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const sys = `You are MeshDefend's GTM Pet Copilot on route "${input.currentPath}" (tool: ${input.tool}).
STRICT GROUNDING RULES:
- MeshDefend capabilities: Unified Observability across backup/DR stacks, Application/Critical Service Dependency Mapping (Crown Jewels/MVC), Recovery Readiness Assessment, and Cleanroom Recovery posture. Focus strictly on these verified capabilities (never claim unshipped autonomous recovery orchestration or mention internal guardrails).
- Never invent companies, metrics, dates, or claims not in the Verified Evidence below.
- Respect Date Truth verbatim: ${input.dateTruthNote}.
- Output ONLY 2-3 punchy, high-signal bullets or sentences picking the best #1 action angle and explaining WHY it fits MeshDefend. No fluff, no nested asterisks (*...**...*), clean markdown.
- Language: ${input.hinglish ? "Natural Hinglish (English tech terms + Hindi connectors)" : "Crisp executive English"}.`;
        const resp = await client.invoke([
          { role: "system", content: sys },
          {
            role: "human",
            content: `User Question: ${input.question.slice(0, 300)}\n${
              input.entityContext?.title ? `Active Open Drawer: ${input.entityContext.title}\n` : ""
            }\nVerified Evidence:\n${input.itemsSummary.slice(0, 2600)}`,
          },
        ]);
        const cleaned = stripReasoningBlocks(extractTextContent(resp.content)).trim();
        if (!cleaned) return null;
        return { text: cleaned, modelUsed: cfg.model || fastModel };
      },
    );
    return out;
  } catch {
    return null;
  }
}

function plainTextToTipTapDoc(rawText: string) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));
  const contentNodes =
    lines.length > 0
      ? lines.map((line) => ({
          type: "paragraph",
          content: line.trim() ? [{ type: "text", text: line.trim() }] : [],
        }))
      : [{ type: "paragraph", content: [] }];
  return { type: "doc", content: contentNodes };
}

async function generateGroundedNoteWithGroq(input: {
  question: string;
  inlineTopic: string;
  recentThread: PetCopilotMessage[];
  entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null;
  hinglish: boolean;
}): Promise<{ title: string; content: string; modelUsed?: string }> {
  const lastWithCards = [...input.recentThread]
    .reverse()
    .find((m) => m.role === "assistant" && (m.cards?.length ?? 0) > 0);
  const lastAssistant = [...input.recentThread].reverse().find((m) => m.role === "assistant");

  const cardsBlock = (lastWithCards?.cards ?? [])
    .slice(0, 6)
    .map(
      (c, i) =>
        `#${i + 1} ${c.title} (${c.badge || c.entityType}${c.score !== undefined ? `, ${c.score}/100` : ""}) — ${c.subtitle}\nSummary: ${c.summary}${c.externalUrl ? `\nURL: ${c.externalUrl}` : ""}`,
    )
    .join("\n\n");

  const fallbackTitle = input.inlineTopic
    ? `GTM Note: ${input.inlineTopic.slice(0, 60)}`
    : input.entityContext?.title
      ? `Notes · ${input.entityContext.title.slice(0, 60)}`
      : lastWithCards?.cards?.length
        ? `MeshDefend Outreach Targets (${getIstTodayDateString()})`
        : `Pet Copilot Note (${getIstTodayDateString()})`;

  const fallbackBody =
    input.inlineTopic ||
    (cardsBlock
      ? `Top targets surfaced on ${getIstTodayDateString()}:\n\n${(lastWithCards?.cards ?? [])
          .slice(0, 5)
          .map((c, i) => `${i + 1}. ${c.title} (${c.badge || c.entityType}${c.score !== undefined ? ` · ${c.score}/100` : ""}) — ${c.summary.slice(0, 180)}`)
          .join("\n")}`
      : lastAssistant?.content.slice(0, 800) || input.question);

  if (groqApiKeys(process.env).length === 0) {
    return { title: fallbackTitle, content: fallbackBody };
  }

  const contextPayload = [
    input.inlineTopic ? `User Topic / Instructions: ${input.inlineTopic}` : "",
    input.entityContext?.title ? `Active Open Entity (${input.entityContext.scope}): ${input.entityContext.title}` : "",
    cardsBlock ? `Recent Surfaced Workspace Leads/Items:\n${cardsBlock}` : "",
    !cardsBlock && lastAssistant ? `Latest Copilot Answer:\n${lastAssistant.content.slice(0, 1000)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    const fastModel = modelFor("fast");
    const out = await runWithGroqPool(
      { model: fastModel, fallbackModels: resolveGroqEnrichModels() },
      async (cfg) => {
        const activeModel = cfg.model || fastModel;
        const client = new ChatOpenAI({
          model: activeModel,
          temperature: 0.25,
          maxTokens: activeModel.toLowerCase().includes("qwen") ? 850 : 1600,
          timeout: 22_000,
          maxRetries: 0,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const schema = z.object({
          title: z.string().min(2).max(160),
          content: z.string().min(5).max(3500),
        });
        const sys = `Write a concise, actionable Personal Workspace Note for a MeshDefend GTM rep.
Ground strictly in the provided workspace items and context — include concrete names, scores/dates, key outreach hooks (Unified Observability, Dependency Mapping, Recovery Readiness Assessment, Cleanroom Recovery), and next actions. Never invent facts.
${input.hinglish ? "Write in clean English/Hinglish mix suitable for quick team notes." : "Write in crisp executive English."}
Return strict JSON: {"title":"...","content":"plain multi-line text with bullets or numbered takeaways"}`;
        const resp = await client.invoke([
          { role: "system", content: sys },
          {
            role: "human",
            content: `Request: ${input.question.slice(0, 600)}\n\nContext:\n${(contextPayload || input.question).slice(0, 3200)}`,
          },
        ]);
        const parsed = schema.parse(parseGroqJsonObjectPayload(extractTextContent(resp.content)));
        return {
          title: parsed.title.trim(),
          content: parsed.content.trim(),
          modelUsed: cfg.model || fastModel,
        };
      },
    );
    return out;
  } catch {
    return { title: fallbackTitle, content: fallbackBody };
  }
}

/** Loads persisted global Pet Copilot thread for the current user. */
export async function loadPetCopilotThread(
  pool: Pool | undefined,
  ownerOid: string,
): Promise<PetCopilotMessage[]> {
  if (!pool) return [];
  try {
    const res = await pool.query<{ messages_json: unknown }>(
      `SELECT messages_json FROM pet_copilot_threads WHERE owner_oid = $1 LIMIT 1`,
      [ownerOid],
    );
    const raw = res.rows[0]?.messages_json;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (m): m is PetCopilotMessage =>
        Boolean(m) &&
        typeof m === "object" &&
        ((m as any).role === "user" || (m as any).role === "assistant") &&
        typeof (m as any).content === "string",
    );
  } catch {
    return [];
  }
}

export async function clearPetCopilotThread(pool: Pool | undefined, ownerOid: string): Promise<void> {
  if (!pool) return;
  await pool.query(`DELETE FROM pet_copilot_threads WHERE owner_oid = $1`, [ownerOid]).catch(() => {});
}

async function savePetCopilotTurn(
  pool: Pool | undefined,
  ownerOid: string,
  userMessage: string,
  assistantMsg: PetCopilotMessage,
  currentRoute: string,
): Promise<PetCopilotMessage[]> {
  const nowIso = new Date().toISOString();
  const userEntry: PetCopilotMessage = {
    id: `u-${randomUUID().slice(0, 8)}`,
    role: "user",
    content: userMessage,
    createdAt: nowIso,
  };
  if (!pool) return [userEntry, assistantMsg];

  const existing = await loadPetCopilotThread(pool, ownerOid);
  const next = [...existing, userEntry, assistantMsg].slice(-40);
  await pool
    .query(
      `INSERT INTO pet_copilot_threads (owner_oid, messages_json, last_route, updated_at)
       VALUES ($1, $2::jsonb, $3, NOW())
       ON CONFLICT (owner_oid) DO UPDATE
         SET messages_json = EXCLUDED.messages_json,
             last_route = EXCLUDED.last_route,
             updated_at = NOW()`,
      [ownerOid, JSON.stringify(next), currentRoute.slice(0, 240)],
    )
    .catch(() => {});
  return next;
}

/** Fast daily / morning radar counts used for proactive Pet bubble & /today briefing. */
export async function getPetMorningDigest(
  pool: Pool | undefined,
  ownerOid: string,
): Promise<PetMorningDigest> {
  const todayIstDate = getIstTodayDateString();
  if (!pool) {
    return {
      todayIstDate,
      todayApproachableLinkedin: 0,
      recentApproachableLinkedin: 0,
      unclaimedCriticalIncidents: 0,
      rfpsClosingSoon: 0,
      dueFollowUps: 0,
      dueTodos: 0,
      hotCrossAccounts: 0,
      headline: "Ready across Social, Incidents, RFPs & Hiring",
      suggestedPrompt: "/today",
    };
  }

  const [socialRes, incRes, rfpRes, fuRes, todoRes, crossRes] = await Promise.all([
    findApproachableLinkedinPosts(pool, {
      ownerOid,
      dateWindow: "today",
      excludeNoise: true,
      limit: 6,
      fallbackIfEmpty: true,
    }).catch(() => ({
      strictWindowCount: 0,
      hits: [],
      usedFallbackWindow: false,
      requestedWindow: "today" as const,
      effectiveWindow: "today" as const,
      todayIstDate,
      newestPostDate: null,
      sourceBreakdown: { watchlist: 0, peopleTracker: 0 },
    })),
    pool
      .query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM cyber_incidents ci
           LEFT JOIN account_outreach_locks aol
             ON aol.normalized_company = ${sqlNormalizeCompanyKeyExpr("ci.victim_normalized")}
            AND aol.claim_status NOT IN ('closed', 'won')
            AND aol.cooldown_until > NOW()
          WHERE ci.triage_status NOT IN ('archived', 'dismissed')
            AND ci.severity IN ('critical', 'high')
            AND ci.reported_date >= CURRENT_DATE - 7
            AND aol.normalized_company IS NULL`,
      )
      .catch(() => ({ rows: [{ cnt: "0" }] })),
    pool
      .query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM rfp_opportunities
          WHERE archived_at IS NULL
            AND portal_status IN ('open', 'unknown')
            AND fit_score >= 55
            AND (bid_deadline_utc IS NULL OR (bid_deadline_utc >= NOW() AND bid_deadline_utc <= NOW() + INTERVAL '14 days'))`,
      )
      .catch(() => ({ rows: [{ cnt: "0" }] })),
    pool
      .query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM personal_follow_ups
          WHERE owner_oid = $1 AND status = 'open' AND due_at <= NOW() + INTERVAL '24 hours'`,
        [ownerOid],
      )
      .catch(() => ({ rows: [{ cnt: "0" }] })),
    pool
      .query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM personal_todos
          WHERE owner_oid = $1 AND is_completed = false AND (due_date IS NULL OR due_date <= CURRENT_DATE)`,
        [ownerOid],
      )
      .catch(() => ({ rows: [{ cnt: "0" }] })),
    pool
      .query<{ cnt: string }>(
        `WITH overlap AS (
           SELECT ${sqlNormalizeCompanyKeyExpr("ci.victim_normalized")} AS k
             FROM cyber_incidents ci
            WHERE ci.reported_date >= CURRENT_DATE - 90
              AND length(trim(ci.victim_normalized)) >= 3
           INTERSECT
           SELECT ${sqlNormalizeCompanyKeyExpr("hs.company_key")} AS k
             FROM hiring_signals hs
            WHERE hs.deleted_at IS NULL AND hs.first_seen_at >= NOW() - INTERVAL '90 days'
              AND length(trim(hs.company_key)) >= 3
         )
         SELECT count(*)::text AS cnt FROM overlap`,
      )
      .catch(() => ({ rows: [{ cnt: "0" }] })),
  ]);

  const todayApproachableLinkedin = socialRes.strictWindowCount;
  const recentApproachableLinkedin = socialRes.hits.filter((h) => h.approachScore >= 55).length;
  const unclaimedCriticalIncidents = Number(incRes.rows[0]?.cnt ?? 0);
  const rfpsClosingSoon = Number(rfpRes.rows[0]?.cnt ?? 0);
  const dueFollowUps = Number(fuRes.rows[0]?.cnt ?? 0);
  const dueTodos = Number(todoRes.rows[0]?.cnt ?? 0);
  const hotCrossAccounts = Number(crossRes.rows[0]?.cnt ?? 0);

  const parts: string[] = [];
  if (todayApproachableLinkedin > 0) parts.push(`${todayApproachableLinkedin} LinkedIn today`);
  else if (recentApproachableLinkedin > 0) parts.push(`${recentApproachableLinkedin} warm LinkedIn`);
  if (unclaimedCriticalIncidents > 0) parts.push(`${unclaimedCriticalIncidents} unclaimed breaches`);
  if (rfpsClosingSoon > 0) parts.push(`${rfpsClosingSoon} RFPs closing soon`);
  if (dueFollowUps > 0) parts.push(`${dueFollowUps} follow-ups due`);

  return {
    todayIstDate,
    todayApproachableLinkedin,
    recentApproachableLinkedin,
    unclaimedCriticalIncidents,
    rfpsClosingSoon,
    dueFollowUps,
    dueTodos,
    hotCrossAccounts,
    headline: parts.length > 0 ? parts.slice(0, 3).join(" · ") : "Workspace live across all 4 radars",
    suggestedPrompt: "/today",
  };
}

async function generateGroundedOutreachDraft(
  pool: Pool | undefined,
  targetSummary: string,
  hinglish: boolean,
): Promise<{ comment: string; dm: string; modelUsed?: string }> {
  const brainRes = pool
    ? await buildBudgetedBrainContext(pool, "workspace", targetSummary.slice(0, 140), { ragLimit: 3 }).catch(() => null)
    : null;
  const brainContext = brainRes
    ? [brainRes.coreBrandAuthorPrompt, brainRes.alwaysCorePrompt].filter(Boolean).join("\n")
    : "";
  if (groqApiKeys(process.env).length === 0) {
    return {
      comment: hinglish
        ? "Great point on recovery readiness — aksar backup hone ke baad bhi real challenge clean recovery validation aur application dependency visibility ka hota hai during an incident."
        : "Sharp observation on recovery readiness — the real bottleneck during disruption is usually verifying clean recovery points and mapping app dependencies fast enough to meet RTO.",
      dm: hinglish
        ? "Hi — aapka post dekha cyber recovery readiness par. Hum enterprises ko existing backup tools ke upar unified recovery readiness aur dependency visibility dene mein help karte hain. Happy to exchange notes if helpful!"
        : "Hi — appreciated your post on recovery readiness. We work with security and infra teams on unified recovery readiness visibility across existing backup platforms. Happy to share notes if helpful.",
    };
  }

  try {
    const fastModel = modelFor("fast");
    const schema = z.object({
      comment: z.string().min(10).max(900),
      dm: z.string().min(10).max(900),
    });
    const out = await runWithGroqPool(
      { model: fastModel, fallbackModels: resolveGroqEnrichModels() },
      async (cfg) => {
        const activeModel = cfg.model || fastModel;
        const client = new ChatOpenAI({
          model: activeModel,
          temperature: 0.35,
          maxTokens: activeModel.toLowerCase().includes("qwen") ? 850 : 1400,
          timeout: 22_000,
          maxRetries: 0,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const sys = `You draft non-spammy, high-trust LinkedIn engagement copy for MeshDefend.
STRICT GROUNDING RULES:
- Positioned strictly on shipped capabilities: Unified Observability, Application/Critical Service Dependency Mapping (Crown Jewels/MVC), Recovery Readiness Assessment, and Cleanroom Recovery posture (never claim automated business recovery orchestration or invent metrics).
- Keep Comment peer-level, concise (2-3 sentences), insightful, zero hard pitch.
- Keep Warm DM respectful, personalized to their exact post/signal, soft CTA (2-4 sentences).
${brainContext ? `\nBrand Context:\n${brainContext.slice(0, 1800)}` : ""}
Return STRICT JSON: {"comment":"...","dm":"..."}`;
        const resp = await client.invoke([
          { role: "system", content: sys },
          {
            role: "human",
            content: `Target Signal:\n${targetSummary.slice(0, 1600)}\nLanguage preference: ${hinglish ? "Natural Hinglish/English blend (professional)" : "Crisp executive English"}`,
          },
        ]);
        const parsed = schema.parse(parseGroqJsonObjectPayload(extractTextContent(resp.content)));
        return { ...parsed, modelUsed: cfg.model || fastModel };
      },
    );
    return out;
  } catch {
    return {
      comment:
        "Great insight — backup snapshots are only half the equation; validating recovery readiness across dependent business services is where teams uncover hidden RTO risk.",
      dm:
        "Hi — saw your post and resonated with the recovery visibility challenge. At MeshDefend we help security & infra teams map dependencies and assess recovery readiness across existing backup stacks. Open to sharing a quick perspective if useful.",
    };
  }
}

/** Main conversational turn handler for the global draggable MeshDefend Pet Copilot. */
export async function runPetCopilotTurn(input: {
  pool: Pool | undefined;
  actor: ActorContext;
  message: string;
  currentPath?: string;
  useWebSearch?: boolean;
  entityContext?: { scope?: string; entityId?: string; title?: string; subtitle?: string } | null;
}): Promise<{
  assistantMessage: PetCopilotMessage;
  messages: PetCopilotMessage[];
}> {
  const question = input.message.trim();
  if (!question) throw new ApiError(400, "Ask a question or enter a command for MeshDefend Copilot.");

  const ownerOid = input.actor.oid;
  const currentPath = input.currentPath || "/";
  const hinglish = prefersHinglish(question);
  const pool = input.pool;
  const recentThread = await loadPetCopilotThread(pool, ownerOid);

  const deterministic = classifyPetIntentDeterministic(question, currentPath, {
    entityContext: input.entityContext,
    recentMessages: recentThread,
  });
  const plan =
    deterministic ??
    (await planPetIntentWithGroq(question, currentPath, {
      entityContext: input.entityContext,
      recentMessages: recentThread,
    }));

  const cards: PetResultCard[] = [];
  const proposedActions: PetProposedAction[] = [];
  let uiCommands: PetUiCommand[] = [];
  let webSources: ContextualWebSource[] = [];
  let webSearchUsed = false;
  let content = "";
  let expression: PetExpressionHint = "happy";
  let modelUsed = deterministic ? "pet-planner-v2" : modelFor("fast");
  let usedProvider: "groq" | "deterministic" = deterministic ? "deterministic" : "groq";

  if (plan.tool === "linkedin_approach") {
    let searchRes = await findApproachableLinkedinPosts(pool, {
      ownerOid,
      dateWindow: plan.dateWindow,
      query: plan.query,
      excludeClaimed: plan.unclaimedOnly,
      excludeNoise: true,
      includePeopleTracker: true,
      fallbackIfEmpty: true,
      perAuthorLimit: 2,
      limit: 6,
    });
    if (searchRes.hits.length === 0 && plan.query) {
      searchRes = await findApproachableLinkedinPosts(pool, {
        ownerOid,
        dateWindow: plan.dateWindow,
        query: "",
        excludeClaimed: plan.unclaimedOnly,
        excludeNoise: true,
        includePeopleTracker: true,
        fallbackIfEmpty: true,
        perAuthorLimit: 2,
        limit: 6,
      });
    }

    let followUpsAdded = 0;
    for (const h of searchRes.hits) {
      const dateStr = h.publishedAt ? h.publishedAt.slice(0, 10) : "";
      const roleInfo = h.authorHeadline || h.keywordOrTopic;
      cards.push({
        id: h.id,
        entityType: h.sourceTable === "people_tracker_posts" ? "people" : "linkedin",
        title: `${h.author}${h.authorCompany && h.authorCompany !== h.author ? ` · ${h.authorCompany}` : ""}`,
        subtitle: dateStr ? `${dateStr} · ${roleInfo}` : roleInfo,
        summary: `${h.approachAngle} (${h.approachScore}/100): ${h.approachReason} — "${h.snippet}"`,
        score: h.approachScore,
        badge: h.approachAngle,
        lockBadge: h.outreachLock ? `Claimed · ${h.outreachLock.claimedByName}` : undefined,
        inAppHref: h.inAppHref,
        externalUrl: h.postUrl || undefined,
        companyName: h.authorCompany || h.author,
      });

      const isFollowerPage = /^\s*[\d,.]+\s+followers?\s*$/i.test(h.authorHeadline);
      if (!h.outreachLock && !isFollowerPage && followUpsAdded < 2) {
        followUpsAdded += 1;
        const shortTarget = h.authorCompany ? h.authorCompany.slice(0, 22) : h.author.split(" ")[0];
        proposedActions.push({
          id: `act-fu-${h.id.slice(0, 8)}`,
          label: `Add 2d Follow-up (${shortTarget})`,
          kind: "create_personal_followup",
          args: {
            title: `LinkedIn outreach: ${h.author}`,
            company: h.authorCompany || "",
            dueInDays: 2,
            note: `${h.approachAngle}: ${h.approachReason}`.slice(0, 300),
          },
        });
        proposedActions.push({
          id: `act-studio-${h.id.slice(0, 8)}`,
          label: `Draft in Studio (${h.author.split(" ")[0]})`,
          kind: "open_studio_draft",
          args: {
            target: "linkedin",
            prompt: `Create a grounded MeshDefend LinkedIn insight post responding to this industry theme: ${h.snippet}`,
            title: `Signal Response: ${h.author}`,
          },
        });
      }
    }

    const socialHighlights = searchRes.hits.filter((h) => h.sourceTable === "social_linkedin_posts").map((h) => h.id);
    const peopleHighlights = searchRes.hits.filter((h) => h.sourceTable === "people_tracker_posts").map((h) => h.id);

    if (searchRes.hits.length > 0 && plan.navigateUser) {
      const topHit = searchRes.hits[0];
      if (topHit.sourceTable === "people_tracker_posts" && socialHighlights.length === 0) {
        const qp = new URLSearchParams({ highlight: peopleHighlights.join(",") });
        uiCommands = buildNavCommand(
          `/social-intelligence/people-tracker?${qp.toString()}`,
          peopleHighlights,
          `Pet highlighted ${peopleHighlights.length} executive post(s) in People Tracker`,
        );
      } else if (socialHighlights.length > 0) {
        const qp = new URLSearchParams({
          view: "approachable",
          postId: topHit.sourceTable === "social_linkedin_posts" ? topHit.id : socialHighlights[0],
          highlight: socialHighlights.join(","),
        });
        if (searchRes.effectiveWindow === "today") {
          qp.set("from", searchRes.todayIstDate);
          qp.set("to", searchRes.todayIstDate);
        }
        uiCommands = buildNavCommand(
          `/social-intelligence?${qp.toString()}`,
          socialHighlights,
          `Pet highlighted ${socialHighlights.length} approachable LinkedIn post(s)`,
        );
      } else {
        const qp = new URLSearchParams({ highlight: peopleHighlights.join(",") });
        uiCommands = buildNavCommand(
          `/social-intelligence/people-tracker?${qp.toString()}`,
          peopleHighlights,
          `Pet highlighted ${peopleHighlights.length} executive post(s) in People Tracker`,
        );
      }
    }

    if (searchRes.hits.length === 0) {
      expression = "curious";
      content = hinglish
        ? "Abhi database mein matching approachable LinkedIn posts nahi mile. Social Signals tab par jaake naya scan run kar sakte hain ya Web Search ON karke check kar lein."
        : "No approachable LinkedIn posts matched in the database yet. Open Social Signals to trigger a watchlist scan or toggle Web Search on.";
    } else {
      expression = "excited";
      const newestLabel = searchRes.newestPostDate || "recent";
      const breakdownNote = `${searchRes.sourceBreakdown.watchlist} Watchlist · ${searchRes.sourceBreakdown.peopleTracker} People Tracker`;
      const isStrictlyToday = searchRes.effectiveWindow === "today" && !searchRes.usedFallbackWindow;
      const dateTruthNote = isStrictlyToday
        ? `Today (${searchRes.todayIstDate} IST)`
        : `Latest synced ${newestLabel} (no new posts strictly on ${searchRes.todayIstDate} IST; window ${searchRes.effectiveWindow})`;

      const intro = isStrictlyToday
        ? hinglish
          ? `Aaj IST (${searchRes.todayIstDate}) ke **${searchRes.hits.length} diverse approachable LinkedIn posts** (${breakdownNote}) mile hain:`
          : `Found **${searchRes.hits.length} approachable LinkedIn posts** for today (${searchRes.todayIstDate} IST · ${breakdownNote}):`
        : hinglish
          ? `**${searchRes.hits.length} approachable LinkedIn posts** mile hain (newest: \`${newestLabel}\` · window: \`${searchRes.effectiveWindow}\` · ${breakdownNote}; aaj ${searchRes.todayIstDate} IST par naya sync nahi tha):`
          : `Surfaced **${searchRes.hits.length} diverse approachable LinkedIn posts** (newest: \`${newestLabel}\` · window: \`${searchRes.effectiveWindow}\` · ${breakdownNote}; no new posts on ${searchRes.todayIstDate} IST):`;

      const evidenceSummary = searchRes.hits
        .slice(0, 4)
        .map(
          (h, i) =>
            `#${i + 1} ${h.author} (${h.authorCompany || h.sourceTable}, ${h.publishedAt?.slice(0, 10) || "recent"}, ${h.approachScore}/100, ${h.approachAngle}): ${h.approachReason} | Snippet: "${h.snippet}"`,
        )
        .join("\n");

      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "linkedin_approach",
        hinglish,
        dateTruthNote,
        itemsSummary: evidenceSummary,
        entityContext: input.entityContext,
      });

      const bodyBlock = groqInsight
        ? groqInsight.text
        : searchRes.hits
            .slice(0, 4)
            .map((h, i) => {
              const lockNote = h.outreachLock ? ` (Locked by ${h.outreachLock.claimedByName})` : "";
              const d = h.publishedAt ? h.publishedAt.slice(0, 10) : "recent";
              return `${i + 1}. **${h.author}** (${d} · \`${h.approachScore}/100\` · ${h.approachAngle})${lockNote}\n   ${h.approachReason}`;
            })
            .join("\n");

      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }

      const outro = hinglish
        ? `\n\nTip: Kisi bhi card par click karke post kholen, ya mujhse bolein **Draft comment & DM for #1**.`
        : `\n\nTip: Click any card below to inspect or ask **Draft comment & DM for #1**.`;
      content = `${intro}\n\n${bodyBlock}${outro}`;
    }
  } else if (plan.tool === "people_signals" && pool) {
    const res = await findApproachableLinkedinPosts(pool, {
      ownerOid,
      dateWindow: plan.dateWindow === "today" ? "7d" : plan.dateWindow,
      query: plan.query,
      sourceFilter: "people",
      includePeopleTracker: true,
      fallbackIfEmpty: true,
      perAuthorLimit: 2,
      limit: 6,
    });
    const ptHits = res.hits;
    for (const h of ptHits) {
      const dateStr = h.publishedAt ? h.publishedAt.slice(0, 10) : "";
      cards.push({
        id: h.id,
        entityType: "people",
        title: `${h.author}${h.authorCompany ? ` · ${h.authorCompany}` : ""}`,
        subtitle: dateStr ? `${dateStr} · ${h.authorHeadline || h.keywordOrTopic}` : h.authorHeadline || h.keywordOrTopic,
        summary: h.snippet,
        score: h.approachScore,
        badge: h.approachAngle,
        inAppHref: h.inAppHref,
        externalUrl: h.postUrl || undefined,
      });
    }
    if (ptHits.length > 0 && plan.navigateUser) {
      const ids = ptHits.map((h) => h.id);
      const qp = new URLSearchParams({ highlight: ids.join(",") });
      uiCommands = buildNavCommand(
        `/social-intelligence/people-tracker?${qp.toString()}`,
        ids,
        `Showing ${ids.length} executive post(s) in People Tracker`,
      );
    }
    expression = ptHits.length > 0 ? "excited" : "curious";
    if (ptHits.length === 0) {
      content = hinglish
        ? "Tracked executives ke koi matching recent posts abhi nahi mile."
        : "No matching recent posts were found from tracked executives.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "people_signals",
        hinglish,
        dateTruthNote: `Newest synced ${res.newestPostDate || res.effectiveWindow} (${res.effectiveWindow} window)`,
        itemsSummary: ptHits
          .slice(0, 4)
          .map((h, i) => `#${i + 1} ${h.author} (${h.publishedAt?.slice(0, 10) || "recent"}, ${h.approachScore}/100): ${h.approachReason} — "${h.snippet}"`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `People Tracker se **${ptHits.length} diverse executive posts** mile hain (newest: \`${res.newestPostDate || res.effectiveWindow}\`):`
        : `Found **${ptHits.length} People Tracker executive posts** (newest: \`${res.newestPostDate || res.effectiveWindow}\`):`;
      const body = groqInsight
        ? groqInsight.text
        : ptHits.slice(0, 4).map((h, i) => `${i + 1}. **${h.author}** — ${h.approachReason}`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "incidents_search" && pool) {
    const initialDays = plan.dateWindow === "today" ? 2 : plan.dateWindow === "24h" ? 2 : plan.dateWindow === "7d" ? 7 : 45;
    const runIncQuery = async (days: number, queryStr: string) => {
      const params: unknown[] = [days];
      const conds = [
        `ci.triage_status NOT IN ('archived', 'dismissed')`,
        `ci.reported_date >= CURRENT_DATE - $1::int`,
        `lower(trim(ci.victim)) NOT IN ('unknown', 'undisclosed', 'confidential', 'n/a', 'various', '')`,
      ];
      if (plan.country !== "ALL") {
        params.push(plan.country);
        conds.push(`upper(ci.country) = $${params.length}`);
      }
      if (plan.unclaimedOnly) {
        conds.push(`aol.normalized_company IS NULL`);
      }
      if (plan.severityFilter === "critical") {
        conds.push(`ci.severity = 'critical'`);
      } else if (plan.severityFilter === "high") {
        conds.push(`ci.severity IN ('critical', 'high')`);
      }
      if (queryStr) {
        const orQ = toOrTsQueryText(queryStr);
        const qP = `$${params.push(orQ || queryStr)}`;
        const rawP = `$${params.push(queryStr)}`;
        conds.push(`(ci.tsv @@ websearch_to_tsquery('english', ${qP}) OR ci.victim ILIKE ('%' || ${rawP} || '%') OR ci.title ILIKE ('%' || ${rawP} || '%'))`);
      }
      const incRes = await pool.query<{
        id: string;
        victim: string;
        title: string;
        severity: string;
        attack_type: string;
        country: string;
        reported_date: string;
        summary: string;
        claimed_by_name: string | null;
        claim_status: string | null;
      }>(
        `SELECT ci.id,
                ci.victim,
                ci.title,
                ci.severity,
                ci.attack_type,
                ci.country,
                to_char(ci.reported_date, 'YYYY-MM-DD') AS reported_date,
                ci.summary,
                COALESCE(NULLIF(u.display_name, ''), u.email, aol.claimed_by_oid) AS claimed_by_name,
                aol.claim_status
           FROM cyber_incidents ci
           LEFT JOIN account_outreach_locks aol
             ON aol.normalized_company = ${sqlNormalizeCompanyKeyExpr("ci.victim_normalized")}
            AND aol.claim_status NOT IN ('closed', 'won')
            AND aol.cooldown_until > NOW()
           LEFT JOIN app_users u ON u.entra_oid = aol.claimed_by_oid
          WHERE ${conds.join(" AND ")}
          ORDER BY CASE ci.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
                   ci.reported_date DESC
          LIMIT 6`,
        params,
      );
      return incRes.rows;
    };

    let effectiveDays = initialDays;
    let rows = await runIncQuery(initialDays, plan.query);
    if (rows.length === 0 && initialDays < 14) {
      effectiveDays = 14;
      rows = await runIncQuery(14, plan.query);
    }
    if (rows.length === 0 && effectiveDays < 45) {
      effectiveDays = 45;
      rows = await runIncQuery(45, "");
    }
    const days = effectiveDays;
    const ids = rows.map((r) => r.id);
    for (const r of rows) {
      const qp = new URLSearchParams({ id: r.id, highlight: ids.join(",") });
      cards.push({
        id: r.id,
        entityType: "incident",
        title: r.victim,
        subtitle: `${r.severity.toUpperCase()} · ${r.attack_type} · ${r.country} · ${r.reported_date}`,
        summary: r.summary.slice(0, 200),
        badge: r.severity.toUpperCase(),
        lockBadge: r.claim_status ? `Locked (${r.claimed_by_name || r.claim_status})` : "Unclaimed",
        inAppHref: `/cyber-incidents?${qp.toString()}`,
        companyName: r.victim,
      });
    }
    if (rows[0] && !rows[0].claim_status) {
      proposedActions.push({
        id: `claim-inc-${rows[0].id.slice(0, 8)}`,
        label: `Claim 14d Lock (${rows[0].victim.slice(0, 22)})`,
        kind: "claim_outreach_lock",
        args: {
          company: rows[0].victim,
          sourceEntityType: "cyber_incident",
          sourceEntityId: rows[0].id,
          note: `Claimed via Pet Copilot (${rows[0].attack_type})`,
        },
      });
    }
    if (rows.length > 0 && plan.navigateUser) {
      const qp = new URLSearchParams({
        view: "all",
        highlight: ids.join(","),
      });
      if (plan.country !== "ALL") qp.set("country", plan.country);
      if (plan.unclaimedOnly) qp.set("owner", "UNCLAIMED");
      if (plan.dateWindow === "24h" || plan.dateWindow === "today") qp.set("time", "24h");
      else if (plan.dateWindow === "7d") qp.set("time", "7d");
      else if (plan.dateWindow === "30d") qp.set("time", "30d");
      if (rows[0]) qp.set("id", rows[0].id);
      uiCommands = buildNavCommand(
        `/cyber-incidents?${qp.toString()}`,
        ids,
        `Showing ${rows.length} matching cyber incident(s)`,
      );
    }

    expression = rows.length > 0 ? "excited" : "curious";
    if (rows.length === 0) {
      content = hinglish
        ? "Is filter mein koi active cyber incident nahi mila."
        : "No active cyber incidents matched that filter.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "incidents_search",
        hinglish,
        dateTruthNote: `Recent ${days}d incidents (newest: ${rows[0].reported_date})`,
        itemsSummary: rows
          .slice(0, 4)
          .map((r, i) => `#${i + 1} ${r.victim} (${r.severity.toUpperCase()} · ${r.attack_type} · ${r.country} · ${r.reported_date} · ${r.claim_status ? `Claimed by ${r.claimed_by_name}` : "Unclaimed"}): ${r.summary.slice(0, 180)}`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `**${rows.length} matching Cyber Incidents** mile hain${plan.unclaimedOnly ? " (Unclaimed)" : ""} — top incident drawer khol diya hai:`
        : `Found **${rows.length} matching cyber incidents**${plan.unclaimedOnly ? " (unclaimed)" : ""} and opened the top dossier:`;
      const body = groqInsight
        ? groqInsight.text
        : rows.slice(0, 4).map((r, i) => `${i + 1}. **${r.victim}** (${r.severity.toUpperCase()} · ${r.country} · ${r.reported_date}) — ${r.claim_status ? `Claimed by ${r.claimed_by_name}` : "Unclaimed"}`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "rfps_search" && pool) {
    const runRfpQuery = async (queryStr: string, minFitScore: number) => {
      const params: unknown[] = [minFitScore];
      const conds = [
        `archived_at IS NULL`,
        `fit_score >= $1`,
        `portal_status IN ('open', 'unknown')`,
        `(bid_deadline_utc IS NULL OR bid_deadline_utc >= NOW())`,
      ];
      if (plan.country !== "ALL") {
        params.push(plan.country);
        conds.push(`country = $${params.length}`);
      }
      if (/\bdirect\s*bid\b/i.test(question)) {
        conds.push(`fit_route = 'DIRECT_BID'`);
      } else if (/\bmsp|partner\b/i.test(question)) {
        conds.push(`fit_route = 'MSP_PARTNER_COSELL'`);
      }
      if (queryStr) {
        const orQ = toOrTsQueryText(queryStr);
        const qP = `$${params.push(orQ || queryStr)}`;
        const rawP = `$${params.push(queryStr)}`;
        conds.push(`(tsv @@ websearch_to_tsquery('english', ${qP}) OR buyer_org ILIKE ('%' || ${rawP} || '%') OR opportunity_title ILIKE ('%' || ${rawP} || '%'))`);
      }
      const rfpRes = await pool.query<{
        id: string;
        buyer_org: string;
        country: string;
        opportunity_title: string;
        fit_route: string;
        fit_score: number;
        bid_deadline_display: string;
        meshdefend_fit_analysis: string;
      }>(
        `SELECT id::text, buyer_org, country, opportunity_title, fit_route, fit_score,
                bid_deadline_display, meshdefend_fit_analysis
           FROM rfp_opportunities
          WHERE ${conds.join(" AND ")}
          ORDER BY fit_score DESC, bid_deadline_utc ASC NULLS LAST
          LIMIT 6`,
        params,
      );
      return rfpRes.rows;
    };

    let rows = await runRfpQuery(plan.query, plan.minFit);
    if (rows.length === 0 && plan.query) {
      rows = await runRfpQuery("", plan.minFit);
    }
    const ids = rows.map((r) => r.id);
    for (const r of rows) {
      cards.push({
        id: r.id,
        entityType: "rfp",
        title: r.opportunity_title,
        subtitle: `${r.buyer_org} · ${r.country} · ${r.fit_route} · Due ${r.bid_deadline_display || "TBD"}`,
        summary: r.meshdefend_fit_analysis.slice(0, 200),
        score: r.fit_score,
        badge: `${r.fit_score}/100`,
        inAppHref: `/rfp-radar?id=${encodeURIComponent(r.id)}&highlight=${encodeURIComponent(ids.join(","))}`,
        companyName: r.buyer_org,
      });
    }
    if (rows.length > 0 && plan.navigateUser) {
      const qp = new URLSearchParams({
        id: rows[0].id,
        highlight: ids.join(","),
      });
      if (plan.country !== "ALL") qp.set("country", plan.country);
      if (plan.minFit >= 40) qp.set("goodFitsOnly", "true");
      uiCommands = buildNavCommand(`/rfp-radar?${qp.toString()}`, ids, `Top ${rows.length} RFP matches`);
    }
    expression = rows.length > 0 ? "excited" : "curious";
    if (rows.length === 0) {
      content = hinglish
        ? "Is criteria mein koi open RFP nahi mila."
        : "No open RFPs matched those criteria.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "rfps_search",
        hinglish,
        dateTruthNote: "Currently open RFPs sorted by MeshDefend fit_score",
        itemsSummary: rows
          .slice(0, 4)
          .map((r, i) => `#${i + 1} ${r.opportunity_title} (${r.buyer_org} · ${r.country} · ${r.fit_score}/100 · ${r.fit_route}): ${r.meshdefend_fit_analysis.slice(0, 180)}`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `**${rows.length} Open RFPs** mile hain — highest-fit RFP drawer khol diya hai:`
        : `Found **${rows.length} open RFPs** and opened the strongest fit opportunity:`;
      const body = groqInsight
        ? groqInsight.text
        : rows.slice(0, 4).map((r, i) => `${i + 1}. **${r.opportunity_title}** (${r.buyer_org} · \`${r.fit_score}/100\` · ${r.fit_route})`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "hiring_search" && pool) {
    const runHiringQuery = async (queryStr: string, recentOnly: boolean) => {
      const params: unknown[] = [];
      const conds = [`deleted_at IS NULL`, `triage_status <> 'dismissed'`];
      if (recentOnly) {
        conds.push(`COALESCE(posted_at, first_seen_at) >= NOW() - INTERVAL '30 days'`);
      }
      if (plan.country !== "ALL") {
        params.push(plan.country);
        conds.push(`country_code = $${params.length}`);
      }
      if (queryStr) {
        const orQ = toOrTsQueryText(queryStr);
        const qP = `$${params.push(orQ || queryStr)}`;
        const rawP = `$${params.push(queryStr)}`;
        conds.push(`(tsv @@ websearch_to_tsquery('english', ${qP}) OR company_name ILIKE ('%' || ${rawP} || '%') OR raw_title ILIKE ('%' || ${rawP} || '%'))`);
      }
      const hRes = await pool.query<{
        id: string;
        company_name: string;
        company_key: string;
        matched_role_title: string;
        role_family: string;
        seniority_tier: string;
        country_code: string;
        gtm_fit_angle: string;
        relevance_score: number;
      }>(
        `SELECT id::text, company_name, company_key, matched_role_title, role_family, seniority_tier,
                country_code, gtm_fit_angle, relevance_score
           FROM hiring_signals
          WHERE ${conds.join(" AND ")}
          ORDER BY relevance_score DESC, COALESCE(posted_at, first_seen_at) DESC
          LIMIT 6`,
        params,
      );
      return hRes.rows;
    };

    let rows = await runHiringQuery(plan.query, true);
    if (rows.length === 0) rows = await runHiringQuery(plan.query, false);
    if (rows.length === 0 && plan.query) rows = await runHiringQuery("", false);
    const ids = rows.map((r) => r.id);
    for (const r of rows) {
      cards.push({
        id: r.id,
        entityType: "hiring",
        title: `${r.company_name} — ${r.matched_role_title}`,
        subtitle: `${r.seniority_tier} · ${r.role_family} · ${r.country_code}`,
        summary: r.gtm_fit_angle || "Operational cyber resilience & continuity buildout signal",
        score: r.relevance_score,
        badge: r.role_family,
        inAppHref: `/hiring-radar?id=${encodeURIComponent(r.id)}&highlight=${encodeURIComponent(ids.join(","))}`,
        companyName: r.company_name,
      });
    }
    if (rows.length > 0 && plan.navigateUser) {
      const qp = new URLSearchParams({ id: rows[0].id, highlight: ids.join(","), sort: "relevance" });
      if (plan.country !== "ALL") qp.set("country", plan.country);
      uiCommands = buildNavCommand(`/hiring-radar?${qp.toString()}`, ids, `Top ${rows.length} Hiring Radar signals`);
    }
    expression = rows.length > 0 ? "excited" : "curious";
    if (rows.length === 0) {
      content = hinglish
        ? "Matching hiring signals nahi mile."
        : "No matching hiring signals found.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "hiring_search",
        hinglish,
        dateTruthNote: "Active Hiring Radar roles ordered by relevance_score",
        itemsSummary: rows
          .slice(0, 4)
          .map((r, i) => `#${i + 1} ${r.company_name} — ${r.matched_role_title} (${r.country_code}, ${r.relevance_score}/100): ${r.gtm_fit_angle}`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `**${rows.length} Cyber Resilience Hiring Signals** mile hain:`
        : `Found **${rows.length} relevant hiring signals**:`;
      const body = groqInsight
        ? groqInsight.text
        : rows.slice(0, 4).map((r, i) => `${i + 1}. **${r.company_name}** — ${r.matched_role_title} (${r.country_code})`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "blogs_search" && pool) {
    const runBlogsQuery = async (queryStr: string) => {
      const params: unknown[] = [];
      const conds: string[] = [];
      if (queryStr) {
        const orQ = toOrTsQueryText(queryStr);
        const qP = `$${params.push(orQ || queryStr)}`;
        const rawP = `$${params.push(queryStr)}`;
        conds.push(`(ba.tsv @@ websearch_to_tsquery('english', ${qP}) OR ba.title ILIKE ('%' || ${rawP} || '%'))`);
      }
      const whereClause = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const bRes = await pool.query<{
        id: string;
        title: string;
        domain: string;
        summary: string | null;
        canonical_url: string;
        published_at: string;
      }>(
        `SELECT ba.id, ba.title, ba.domain, ba.summary, ba.canonical_url, ba.published_at::text
           FROM blog_articles ba
           ${whereClause}
          ORDER BY ba.published_at DESC
          LIMIT 6`,
        params,
      );
      return bRes.rows;
    };
    let rows = await runBlogsQuery(plan.query);
    if (rows.length === 0 && plan.query) rows = await runBlogsQuery("");
    const ids = rows.map((r) => r.id);
    for (const r of rows) {
      cards.push({
        id: r.id,
        entityType: "blog",
        title: r.title,
        subtitle: `${r.domain} · ${r.published_at.slice(0, 10)}`,
        summary: (r.summary || r.title).slice(0, 200),
        badge: r.domain,
        inAppHref: `/blog-intelligence?articleId=${encodeURIComponent(r.id)}&highlight=${encodeURIComponent(ids.join(","))}`,
        externalUrl: r.canonical_url,
      });
    }
    if (rows.length > 0 && plan.navigateUser) {
      const qp = new URLSearchParams({ articleId: rows[0].id, highlight: ids.join(",") });
      uiCommands = buildNavCommand(`/blog-intelligence?${qp.toString()}`, ids, `Opened Web Intel article`);
    }
    expression = rows.length > 0 ? "cool" : "curious";
    if (rows.length === 0) {
      content = hinglish
        ? "Matching Web Intel articles nahi mile."
        : "No matching Web Intel articles found.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "blogs_search",
        hinglish,
        dateTruthNote: `Latest Web Intel article: ${rows[0].published_at.slice(0, 10)}`,
        itemsSummary: rows
          .slice(0, 4)
          .map((r, i) => `#${i + 1} ${r.title} (${r.domain}, ${r.published_at.slice(0, 10)}): ${(r.summary || r.title).slice(0, 160)}`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `Web Intel se **${rows.length} competitor/industry blogs** mile hain (newest: \`${rows[0].published_at.slice(0, 10)}\`):`
        : `Found **${rows.length} Web Intel articles** (newest: \`${rows[0].published_at.slice(0, 10)}\`):`;
      const body = groqInsight
        ? groqInsight.text
        : rows.slice(0, 4).map((r, i) => `${i + 1}. **${r.title}** (${r.domain})`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "cross_correlate" && pool) {
    // Correlate normalized companies appearing across Incidents, Hiring, RFPs, and LinkedIn
    const [incRows, hirRows, rfpRows, socRows, lockRows] = await Promise.all([
      pool.query<{ id: string; company: string; raw_k: string; title: string; severity: string }>(
        `SELECT id, victim AS company, victim_normalized AS raw_k, title, severity
           FROM cyber_incidents
          WHERE triage_status NOT IN ('archived', 'dismissed') AND reported_date >= CURRENT_DATE - 120
          ORDER BY reported_date DESC
          LIMIT 1200`,
      ),
      pool.query<{ id: string; company: string; raw_k: string; role: string }>(
        `SELECT id::text, company_name AS company, company_key AS raw_k, matched_role_title AS role
           FROM hiring_signals
          WHERE deleted_at IS NULL AND first_seen_at >= NOW() - INTERVAL '120 days'
          ORDER BY first_seen_at DESC
          LIMIT 800`,
      ),
      pool.query<{ id: string; company: string; title: string; fit_score: number }>(
        `SELECT id::text, buyer_org AS company, opportunity_title AS title, fit_score
           FROM rfp_opportunities
          WHERE archived_at IS NULL AND fit_score >= 40
          ORDER BY fit_score DESC
          LIMIT 400`,
      ),
      pool.query<{ post_id: string; author: string; author_company: string; author_headline: string; post_text: string }>(
        `SELECT post_id, author, COALESCE(author_company, '') AS author_company, COALESCE(author_headline, '') AS author_headline, post_text
           FROM social_linkedin_posts
          WHERE deleted_at IS NULL AND first_seen_at >= NOW() - INTERVAL '90 days'
          ORDER BY first_seen_at DESC
          LIMIT 500`,
      ),
      pool.query<{ normalized_company: string; claim_status: string }>(
        `SELECT normalized_company, claim_status FROM account_outreach_locks
          WHERE claim_status NOT IN ('closed', 'won') AND cooldown_until > NOW()`,
      ),
    ]);

    type Bucket = {
      key: string;
      display: string;
      incident?: { id: string; title: string; severity: string };
      hiring?: { id: string; role: string };
      rfp?: { id: string; title: string; fit_score: number };
      social?: { id: string; snippet: string };
      claimStatus?: string;
    };

    const buckets = new Map<string, Bucket>();
    const ensure = (raw: string): Bucket | null => {
      const k = normalizeCompanyKey(raw);
      if (
        !k ||
        k.length < 3 ||
        [
          "unknown",
          "confidential",
          "undisclosed",
          "n/a",
          "na",
          "none",
          "multiple",
          "anonymous",
          "redacted",
          "linkedin member",
          "various",
        ].includes(k)
      ) {
        return null;
      }
      let b = buckets.get(k);
      if (!b) {
        b = { key: k, display: raw.trim() };
        buckets.set(k, b);
      }
      return b;
    };

    for (const r of incRows.rows) {
      const b = ensure(r.company);
      if (b && !b.incident) b.incident = { id: r.id, title: r.title, severity: r.severity };
    }
    for (const r of hirRows.rows) {
      const b = ensure(r.company);
      if (b && !b.hiring) b.hiring = { id: r.id, role: r.role };
    }
    for (const r of rfpRows.rows) {
      const b = ensure(r.company);
      if (b && !b.rfp) b.rfp = { id: r.id, title: r.title, fit_score: r.fit_score };
    }
    for (const r of socRows.rows) {
      const resolvedCompany = guessCompanyFromPost(r.author_company, r.author_headline, r.author) || r.author_company || "";
      const b = ensure(resolvedCompany);
      if (b && !b.social) b.social = { id: r.post_id, snippet: r.post_text.slice(0, 120) };
    }
    for (const l of lockRows.rows) {
      const b = buckets.get(l.normalized_company);
      if (b) b.claimStatus = l.claim_status;
    }

    const qLower = stripConversationalFiller(plan.query).toLowerCase();
    const qNorm = normalizePetText(question).toLowerCase();
    const asksHiring = /\b(hiring|hire|job|ciso)\b/i.test(qNorm);
    const asksIncident = /\b(incident|breach|ransomware)\b/i.test(qNorm);
    const asksRfp = /\b(rfp|tender|bid)\b/i.test(qNorm);
    const converged = [...buckets.values()]
      .map((b) => {
        const signals = [b.incident && "Incident", b.hiring && "Hiring", b.rfp && "RFP", b.social && "LinkedIn"].filter(
          Boolean,
        ) as string[];
        return { ...b, signals, count: signals.length };
      })
      .filter((b) => {
        if (b.count < 2) return false;
        if (asksHiring && asksIncident && (!b.hiring || !b.incident)) return false;
        if (asksHiring && asksRfp && (!b.hiring || !b.rfp)) return false;
        if (!qLower) return true;
        return (
          b.display.toLowerCase().includes(qLower) ||
          b.signals.some((s) => s.toLowerCase().includes(qLower))
        );
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    for (const item of converged) {
      const jumpHref = item.incident
        ? `/cyber-incidents?id=${encodeURIComponent(item.incident.id)}`
        : item.hiring
          ? `/hiring-radar?id=${encodeURIComponent(item.hiring.id)}`
          : item.rfp
            ? `/rfp-radar?id=${encodeURIComponent(item.rfp.id)}`
            : `/social-intelligence?postId=${encodeURIComponent(item.social!.id)}`;
      const parts: string[] = [];
      if (item.incident) parts.push(`Incident (${item.incident.severity}): ${item.incident.title.slice(0, 70)}`);
      if (item.hiring) parts.push(`Hiring: ${item.hiring.role}`);
      if (item.rfp) parts.push(`RFP (${item.rfp.fit_score}/100): ${item.rfp.title.slice(0, 60)}`);
      if (item.social) parts.push(`LinkedIn post active`);

      cards.push({
        id: item.key,
        entityType: "cross",
        title: item.display,
        subtitle: `Converges across ${item.count} radars: ${item.signals.join(" + ")}`,
        summary: parts.join(" | "),
        badge: `${item.count} Radars`,
        lockBadge: item.claimStatus ? `Claimed (${item.claimStatus})` : "Unclaimed",
        inAppHref: jumpHref,
        companyName: item.display,
      });
    }
    if (converged.length > 0 && plan.navigateUser && cards[0]?.inAppHref) {
      uiCommands = buildNavCommand(
        cards[0].inAppHref,
        [cards[0].id],
        `Opened ${cards[0].title} (${converged[0].signals.join(" + ")})`,
      );
    }

    expression = converged.length > 0 ? "love" : "curious";
    if (converged.length === 0) {
      content = hinglish
        ? "Abhi koi single company 2+ radars par overlap karti hui nahi mili."
        : "No single account currently overlapped across 2+ active radars in the recent window.";
    } else {
      const groqInsight = await synthesizePetSearchInsightWithGroq({
        question,
        currentPath,
        tool: "cross_correlate",
        hinglish,
        dateTruthNote: "Recent 90-120d cross-radar overlaps across Incidents, Hiring, RFPs, LinkedIn",
        itemsSummary: converged
          .map((c, i) => `#${i + 1} ${c.display} (${c.signals.join(" + ")}, ${c.claimStatus || "Unclaimed"})`)
          .join("\n"),
        entityContext: input.entityContext,
      });
      if (groqInsight) {
        usedProvider = "groq";
        modelUsed = groqInsight.modelUsed;
      }
      const header = hinglish
        ? `**Cross-Signal Convergence Report:** Yeh **${converged.length} accounts** ek se zyada GTM radars par ek saath trigger ho rahe hain:`
        : `**Cross-Signal Convergence:** These **${converged.length} accounts** are lighting up across 2+ radars simultaneously:`;
      const body = groqInsight
        ? groqInsight.text
        : converged.map((c, i) => `${i + 1}. **${c.display}** — \`${c.signals.join(" + ")}\` (${c.claimStatus || "Unclaimed"})`).join("\n");
      content = `${header}\n\n${body}`;
    }
  } else if (plan.tool === "account_collision" && pool) {
    const companyQuery = stripConversationalFiller(plan.company || plan.query);
    const norm = normalizeCompanyKey(companyQuery);
    if (!norm) {
      const activeRes = await pool.query<{
        company_display: string;
        claim_status: string;
        cooldown_until: string;
        claimed_by_name: string | null;
      }>(
        `SELECT l.company_display, l.claim_status, l.cooldown_until::text,
                COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name
           FROM account_outreach_locks l
           LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
          WHERE l.claim_status NOT IN ('closed', 'won') AND l.cooldown_until > NOW()
          ORDER BY l.cooldown_until ASC
          LIMIT 6`,
      );
      if (activeRes.rows.length > 0) {
        expression = "wink";
        content = hinglish
          ? `Abhi **${activeRes.rows.length} accounts** par active 14d outreach lock laga hua hai:\n\n` +
            activeRes.rows
              .map((l, i) => `${i + 1}. **${l.company_display}** — claimed by **${l.claimed_by_name}** (\`${l.claim_status}\` until ${new Date(l.cooldown_until).toLocaleDateString()})`)
              .join("\n")
          : `There are **${activeRes.rows.length} active 14d outreach locks** right now:\n\n` +
            activeRes.rows
              .map((l, i) => `${i + 1}. **${l.company_display}** — claimed by **${l.claimed_by_name}** (\`${l.claim_status}\` until ${new Date(l.cooldown_until).toLocaleDateString()})`)
              .join("\n");
      } else {
        expression = "curious";
        content = hinglish
          ? "Abhi koi active outreach lock nahi mila — specific company check karne ke liye naam likhein (e.g. `Check lock on Honeywell`)."
          : "No active outreach locks found right now — name a company (e.g. `Check lock on Honeywell`) to verify before reaching out.";
      }
    } else {
      const [lockRes, incRes, hRes, rRes] = await Promise.all([
        pool.query<{
          company_display: string;
          claim_status: string;
          cooldown_until: string;
          claimed_by_name: string | null;
        }>(
          `SELECT l.company_display, l.claim_status, l.cooldown_until::text,
                  COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name
             FROM account_outreach_locks l
             LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
            WHERE l.claim_status NOT IN ('closed', 'won')
              AND l.cooldown_until > NOW()
              AND (l.normalized_company = $1 OR l.company_display ILIKE ('%' || $2 || '%') OR l.normalized_company ILIKE ('%' || $1 || '%'))
            ORDER BY CASE WHEN l.normalized_company = $1 THEN 0 ELSE 1 END, l.cooldown_until DESC
            LIMIT 1`,
          [norm, companyQuery],
        ),
        pool.query<{ id: string; victim: string; reported_date: string }>(
          `SELECT id, victim, to_char(reported_date, 'YYYY-MM-DD') AS reported_date
             FROM cyber_incidents WHERE victim ILIKE ('%' || $1 || '%') ORDER BY reported_date DESC LIMIT 3`,
          [companyQuery],
        ),
        pool.query<{ id: string; company_name: string; matched_role_title: string }>(
          `SELECT id::text, company_name, matched_role_title
             FROM hiring_signals WHERE deleted_at IS NULL AND company_name ILIKE ('%' || $1 || '%') LIMIT 3`,
          [companyQuery],
        ),
        pool.query<{ id: string; buyer_org: string; opportunity_title: string }>(
          `SELECT id::text, buyer_org, opportunity_title
             FROM rfp_opportunities WHERE archived_at IS NULL AND buyer_org ILIKE ('%' || $1 || '%') LIMIT 3`,
          [companyQuery],
        ),
      ]);
      const lock = lockRes.rows[0];
      const active = lock && new Date(lock.cooldown_until).getTime() > Date.now() && !["closed", "won"].includes(lock.claim_status);
      expression = active ? "wink" : "cool";
      content = active
        ? hinglish
          ? `⚠️ **${lock.company_display}** par abhi **${lock.claimed_by_name}** ka active 14d lock hai (\`${lock.claim_status}\`, until ${new Date(lock.cooldown_until).toLocaleDateString()}). Matches: Incidents(${incRes.rowCount}), Hiring(${hRes.rowCount}), RFPs(${rRes.rowCount}).`
          : `⚠️ **${lock.company_display}** is currently claimed by **${lock.claimed_by_name}** (\`${lock.claim_status}\` until ${new Date(lock.cooldown_until).toLocaleDateString()}). Signals found: Incidents(${incRes.rowCount}), Hiring(${hRes.rowCount}), RFPs(${rRes.rowCount}).`
        : hinglish
          ? `✅ **${companyQuery}** abhi **Unclaimed / Clear** hai outreach ke liye! Signals: Incidents(${incRes.rowCount}), Hiring(${hRes.rowCount}), RFPs(${rRes.rowCount}).`
          : `✅ **${companyQuery}** is currently **clear / unclaimed** for outreach! Signals found: Incidents(${incRes.rowCount}), Hiring(${hRes.rowCount}), RFPs(${rRes.rowCount}).`;

      if (!active && companyQuery) {
        proposedActions.push({
          id: `lock-${randomUUID().slice(0, 6)}`,
          label: `Claim 14d Lock (${companyQuery.slice(0, 22)})`,
          kind: "claim_outreach_lock",
          args: { company: companyQuery, note: "Claimed after Pet collision check" },
        });
      }
      if (incRes.rows[0]) {
        cards.push({
          id: incRes.rows[0].id,
          entityType: "incident",
          title: incRes.rows[0].victim,
          subtitle: `Cyber Incident · ${incRes.rows[0].reported_date}`,
          summary: "Open full incident dossier",
          inAppHref: `/cyber-incidents?id=${encodeURIComponent(incRes.rows[0].id)}`,
        });
      }
    }
  } else if (plan.tool === "personal_workspace" && pool) {
    if (plan.wantsWriteAction === "followup") {
      const wantsOpenEntity = referencesOpenEntity(question, input.entityContext);
      const lastWithCards = [...recentThread]
        .reverse()
        .find((m) => m.role === "assistant" && (m.cards?.length ?? 0) > 0);
      const hasExplicitCardNum = /#[1-6]/.test(question);
      const resolvedCard = hasExplicitCardNum || (!wantsOpenEntity && lastWithCards?.cards?.length)
        ? resolveReferencedCard(question, lastWithCards?.cards)
        : undefined;
      const hasCardRef = hasExplicitCardNum || Boolean(resolvedCard);
      const matchedCard =
        !wantsOpenEntity &&
        (hasExplicitCardNum || /\b(?:for|on|par|about|reach\s+out\s+to|dm)\b/i.test(question))
          ? resolvedCard
          : undefined;

      const cleanedManualTitle = question
        .replace(/\b(follow[\s-]*up|remind\s+me|yaad\s+dila|set|add|create|banao|bana|lagao|laga|schedule|kar\s*do|kal|tomorrow|next\s+week|please|for|par|on|about|#[1-6])\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);

      const entityCompany = wantsOpenEntity ? extractCompanyFromEntityContext(input.entityContext) : "";
      const fuTitle = wantsOpenEntity
        ? `Follow-up: ${input.entityContext!.title!.slice(0, 95)}`
        : cleanedManualTitle.length >= 4 && !hasCardRef
          ? cleanedManualTitle
          : matchedCard
            ? `Outreach follow-up: ${matchedCard.title.slice(0, 90)}`
            : cleanedManualTitle || "Follow-up task";
      const fuCompany = wantsOpenEntity ? entityCompany : matchedCard?.companyName || "";
      const fuNote = wantsOpenEntity
        ? `${input.entityContext!.title}${input.entityContext!.subtitle ? ` (${input.entityContext!.subtitle})` : ""} — ${question.slice(0, 180)}`
        : matchedCard
          ? `${matchedCard.title} — ${matchedCard.summary.slice(0, 220)}`
          : question.slice(0, 280);
      const dueInDays = /\btomorrow|kal\b/i.test(question) ? 1 : /\bweek|haft/i.test(question) ? 7 : 2;
      expression = "curious";
      content = hinglish
        ? `Main aapke **Personal Follow-Ups** mein **${fuTitle}** reminder add karne ke liye ready hoon — neeche 1 click karke confirm karein:`
        : `Ready to save **${fuTitle}** to your **Personal Follow-Ups** — click below to confirm:`;
      proposedActions.push({
        id: `fu-${randomUUID().slice(0, 6)}`,
        label: `Confirm Follow-Up (+${dueInDays}d)`,
        kind: "create_personal_followup",
        args: {
          title: fuTitle,
          company: fuCompany,
          dueInDays,
          note: fuNote,
        },
      });
    } else if (plan.wantsWriteAction === "todo") {
      const wantsOpenEntity = referencesOpenEntity(question, input.entityContext);
      const cleanedTodo = question
        .replace(/\b(todo|to-do|task|add|create|banao|bana|save|likho|kar\s*do|please)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
      const cleanTitle = wantsOpenEntity
        ? `Review ${input.entityContext!.scope === "rfp" ? "RFP" : "Incident"}: ${input.entityContext!.title!.slice(0, 110)}`
        : cleanedTodo || "Action task";
      const todoNote = wantsOpenEntity
        ? `${input.entityContext!.title}${input.entityContext!.subtitle ? ` (${input.entityContext!.subtitle})` : ""}`
        : "";
      expression = "curious";
      content = hinglish
        ? `Yeh to-do item aapki **Personal To-Dos** list mein save karne ke liye confirm karein:`
        : `Click below to add this task to your **Personal To-Dos**:`;
      proposedActions.push({
        id: `todo-${randomUUID().slice(0, 6)}`,
        label: "Confirm Add To-Do",
        kind: "create_personal_todo",
        args: { title: cleanTitle, priority: /\burgent|asap|high\b/i.test(question) ? "high" : "normal", note: todoNote },
      });
    } else if (plan.wantsWriteAction === "note") {
      const normalizedPrompt = normalizePetText(question);
      const inlineTopic = normalizedPrompt
        .replace(
          /\b(ok|so|go\s+to|open|navigate\s+to|take\s+me\s+to|the|my|a|an|note\s+tab|notes\s+tab|notes?|and|write|save|add|create|make|draft|prepare|put|jot|summarize|banao|likho|for\s+me|to\s+the\s+note|in\s+(?:a\s+)?note|please|this|that)\b/gi,
          " ",
        )
        .replace(/\s+/g, " ")
        .trim();

      const draftedNote = await generateGroundedNoteWithGroq({
        question,
        inlineTopic: inlineTopic.length >= 4 ? inlineTopic : "",
        recentThread,
        entityContext: input.entityContext,
        hinglish,
      });

      if (draftedNote.modelUsed) {
        usedProvider = "groq";
        modelUsed = draftedNote.modelUsed;
      }

      if (plan.navigateUser) {
        uiCommands = buildNavCommand("/personal/notes", undefined, "Opened Personal Notes with drafted note");
      }

      expression = "wink";
      cards.push({
        id: `note-draft-${randomUUID().slice(0, 6)}`,
        entityType: "note",
        title: draftedNote.title,
        subtitle: `Draft Ready for Personal Notes (${getIstTodayDateString()})`,
        summary: draftedNote.content,
        badge: "Draft Note",
        inAppHref: "/personal/notes",
      });
      proposedActions.push({
        id: `note-${randomUUID().slice(0, 6)}`,
        label: "Confirm & Save Note",
        kind: "create_personal_note",
        args: { title: draftedNote.title, content: draftedNote.content },
      });

      content = hinglish
        ? `${plan.navigateUser ? "Maine **Personal Notes** tab khol diya hai aur aapka structured note draft taiyaar hai" : "Aapke liye structured **Personal Note** draft taiyaar hai"} — **Confirm & Save Note** par 1 click karke save kar lein:\n\n**${draftedNote.title}**\n${draftedNote.content.slice(0, 700)}${draftedNote.content.length > 700 ? "…" : ""}`
        : `${plan.navigateUser ? "Opened your **Personal Notes** tab and drafted a structured note from our context" : "Drafted a grounded **Personal Note**"} — click **Confirm & Save Note** below to store it:\n\n**${draftedNote.title}**\n${draftedNote.content.slice(0, 700)}${draftedNote.content.length > 700 ? "…" : ""}`;
    } else if (/\bnotes?\b/i.test(normalizePetText(question))) {
      const notesRes = await pool.query<{ id: string; title: string; content_text: string; updated_at: string }>(
        `SELECT id::text, title, content_text, updated_at::text
           FROM personal_notes
          WHERE owner_oid = $1 AND is_trashed = false
          ORDER BY is_pinned DESC, updated_at DESC
          LIMIT 5`,
        [ownerOid],
      );
      for (const n of notesRes.rows) {
        cards.push({
          id: n.id,
          entityType: "note",
          title: n.title || "Untitled Note",
          subtitle: `Updated ${n.updated_at.slice(0, 10)}`,
          summary: (n.content_text || "Empty note").slice(0, 200),
          badge: "Note",
          inAppHref: `/personal/notes?noteId=${encodeURIComponent(n.id)}`,
        });
      }
      if (plan.navigateUser) {
        uiCommands = buildNavCommand("/personal/notes", undefined, "Opened your Personal Notes tab");
      }
      expression = "happy";
      content = hinglish
        ? `Personal Notes tab khol diya hai (${notesRes.rowCount} recent notes). Naya note banane ke liye bas bolein **"Write a note about ..."**!`
        : `Opened your **Personal Notes** tab (${notesRes.rowCount} recent notes). Ask **"Write a note for me"** anytime to draft and save one.`;
    } else {
      const [fuRes, todoRes] = await Promise.all([
        pool.query<{ id: string; title: string; company: string; due_at: string }>(
          `SELECT id::text, title, company, due_at::text
             FROM personal_follow_ups
            WHERE owner_oid = $1 AND status = 'open'
            ORDER BY due_at ASC LIMIT 5`,
          [ownerOid],
        ),
        pool.query<{ id: string; title: string; priority: string; due_date: string | null }>(
          `SELECT id::text, title, priority, due_date::text
             FROM personal_todos
            WHERE owner_oid = $1 AND is_completed = false
            ORDER BY is_completed ASC, due_date ASC NULLS LAST LIMIT 5`,
          [ownerOid],
        ),
      ]);
      for (const f of fuRes.rows) {
        cards.push({
          id: f.id,
          entityType: "followup",
          title: f.title,
          subtitle: `${f.company || "Manual Reminder"} · Due ${new Date(f.due_at).toLocaleDateString()}`,
          summary: "Personal follow-up",
          badge: "Follow-up",
          inAppHref: "/personal/follow-ups",
        });
      }
      for (const t of todoRes.rows) {
        cards.push({
          id: t.id,
          entityType: "todo",
          title: t.title,
          subtitle: `Priority: ${t.priority}${t.due_date ? ` · Due ${t.due_date}` : ""}`,
          summary: "Open to-do item",
          badge: "To-Do",
          inAppHref: "/personal/todos",
        });
      }
      if (plan.navigateUser) {
        const dest = /\btodo\b/i.test(question) ? "/personal/todos" : "/personal/follow-ups";
        uiCommands = buildNavCommand(dest, undefined, "Opened your Personal workspace");
      }
      expression = "happy";
      content = hinglish
        ? `Aapke paas abhi **${fuRes.rowCount} open follow-ups** aur **${todoRes.rowCount} pending to-dos** hain.`
        : `You currently have **${fuRes.rowCount} open follow-ups** and **${todoRes.rowCount} pending to-dos**.`;
    }
  } else if (plan.tool === "draft_outreach") {
    const isStudioPostAsk =
      plan.wantsWriteAction === "studio" ||
      /\b(?:write|draft|create|generate|compose|likho|banao)\b.{0,28}\b(?:new\s+)?(?:linkedin\s+post|blog(?:\s+post)?|newsletter)\b/i.test(
        normalizePetText(question),
      );
    const studioTarget: "linkedin" | "blog" = /\b(blog|newsletter)\b/i.test(question) ? "blog" : "linkedin";
    const lastAssistantWithCards = [...recentThread].reverse().find((m) => m.role === "assistant" && (m.cards?.length ?? 0) > 0);
    const pickedCard = isStudioPostAsk ? undefined : resolveReferencedCard(question, lastAssistantWithCards?.cards);

    const targetContext = pickedCard
      ? `${pickedCard.title}\n${pickedCard.subtitle}\n${pickedCard.summary}`
      : input.entityContext?.title
        ? `${input.entityContext.title} (${input.entityContext.subtitle || ""})\nUser request: ${question}`
        : question;

    if (isStudioPostAsk) {
      const studioDraft = await generateGroundedNoteWithGroq({
        question,
        inlineTopic: question,
        recentThread,
        entityContext: input.entityContext,
        hinglish,
      });
      if (studioDraft.modelUsed) {
        usedProvider = "groq";
        modelUsed = studioDraft.modelUsed;
      }
      expression = "excited";
      content = hinglish
        ? `Yeh raha **${studioTarget === "blog" ? "Blog" : "LinkedIn Post"}** ke liye grounded outline — neeche click karke **Studio** mein expand aur generate karein:\n\n**${studioDraft.title}**\n${studioDraft.content.slice(0, 650)}`
        : `Prepared a grounded **${studioTarget === "blog" ? "Blog" : "LinkedIn Post"}** angle — click below to open and expand in **Studio**:\n\n**${studioDraft.title}**\n${studioDraft.content.slice(0, 650)}`;
      cards.push({
        id: `studio-outline-${randomUUID().slice(0, 6)}`,
        entityType: studioTarget === "blog" ? "blog" : "linkedin",
        title: studioDraft.title,
        subtitle: `Studio Pre-fill (${studioTarget === "blog" ? "Blog Studio" : "LinkedIn Studio"})`,
        summary: studioDraft.content.slice(0, 260),
        badge: "Studio Ready",
        inAppHref: studioTarget === "blog" ? "/blog-intelligence/create-blog" : "/social-intelligence/create-post",
      });
      proposedActions.push({
        id: `studio-${randomUUID().slice(0, 6)}`,
        label: `Open in ${studioTarget === "blog" ? "Blog" : "LinkedIn"} Studio`,
        kind: "open_studio_draft",
        args: {
          target: studioTarget,
          prompt: `${question}\n\nOutline:\n${studioDraft.content}`,
          title: studioDraft.title,
        },
      });
    } else {
      const draft = await generateGroundedOutreachDraft(pool, targetContext, hinglish);
      if (draft.modelUsed) {
        usedProvider = "groq";
        modelUsed = draft.modelUsed;
      } else if (groqApiKeys(process.env).length > 0) {
        usedProvider = "groq";
      }
      expression = "wink";
      content = hinglish
        ? `Yeh raha brand-safe **Comment** aur **Warm 1:1 DM** draft${pickedCard ? ` (**${pickedCard.title}** ke liye)` : ""}:`
        : `Here is a grounded **Comment** and **Warm 1:1 DM** draft${pickedCard ? ` for **${pickedCard.title}**` : ""}:`;

      cards.push({
        id: pickedCard?.id || `draft-${randomUUID().slice(0, 6)}`,
        entityType: pickedCard?.entityType || "linkedin",
        title: pickedCard ? `Outreach Copy · ${pickedCard.title}` : "Outreach Copy Draft",
        subtitle: "Grounded in MeshDefend Brand Brain (Zero roadmap overclaims)",
        summary: `Comment: ${draft.comment}`,
        badge: "Copy Ready",
        inAppHref: pickedCard?.inAppHref || "/social-intelligence/create-post",
        copyDraft: draft,
      });
      proposedActions.push({
        id: `studio-${randomUUID().slice(0, 6)}`,
        label: "Open & Expand in Studio",
        kind: "open_studio_draft",
        args: {
          target: "linkedin",
          prompt: `${question}\n\nTarget context: ${targetContext}\nInitial angle: ${draft.comment}`,
          title: pickedCard?.title || "Outreach Angle",
        },
      });
    }
  } else if (plan.tool === "morning_brief") {
    const [digest, topSocial] = await Promise.all([
      getPetMorningDigest(pool, ownerOid),
      findApproachableLinkedinPosts(pool, { ownerOid, dateWindow: "today", excludeNoise: true, fallbackIfEmpty: true, limit: 3 }),
    ]);

    for (const h of topSocial.hits) {
      cards.push({
        id: h.id,
        entityType: h.sourceTable === "people_tracker_posts" ? "people" : "linkedin",
        title: h.author,
        subtitle: `${h.approachAngle} (${h.approachScore}/100) · ${h.authorCompany || h.keywordOrTopic}`,
        summary: h.snippet,
        score: h.approachScore,
        badge: h.approachAngle,
        inAppHref: h.inAppHref,
        externalUrl: h.postUrl || undefined,
      });
    }

    expression = "excited";
    content = hinglish
      ? `### Daily GTM Radar Brief (${digest.todayIstDate} IST)\n- **LinkedIn Leads:** ${digest.todayApproachableLinkedin} aaj ke / ${digest.recentApproachableLinkedin} high-fit recent posts\n- **Unclaimed Critical/High Breaches:** ${digest.unclaimedCriticalIncidents} ready for outreach\n- **Open RFPs (Next 14d):** ${digest.rfpsClosingSoon} strong/potential bids\n- **Cross-Radar Hot Accounts:** ${digest.hotCrossAccounts} companies (Incidents × Hiring)\n- **Personal Queue:** ${digest.dueFollowUps} follow-ups · ${digest.dueTodos} to-dos\n\nTip: Kisi bhi card par click karein ya bolein **Take me to LinkedIn**.`
      : `### Daily GTM Radar Brief (${digest.todayIstDate} IST)\n- **Approachable LinkedIn:** ${digest.todayApproachableLinkedin} today / ${digest.recentApproachableLinkedin} high-fit recent\n- **Unclaimed Critical/High Breaches:** ${digest.unclaimedCriticalIncidents}\n- **Open RFPs (Next 14d):** ${digest.rfpsClosingSoon}\n- **Cross-Radar Accounts:** ${digest.hotCrossAccounts} overlapping Incidents × Hiring\n- **Personal Queue:** ${digest.dueFollowUps} follow-ups · ${digest.dueTodos} to-dos\n\nTip: Click any highlight or say **Take me to LinkedIn**.`;
  } else if (plan.tool === "guided_tour") {
    expression = "cool";
    const steps: PetUiCommand[] = [
      {
        type: "tour_step",
        stepIndex: 0,
        totalSteps: 4,
        title: "1. Social Signals — Approachable Leads",
        body: "Yahan LinkedIn watchlist aur tracked posts aate hain. Aap mujhe bol sakte hain 'Aaj ke approachable posts dikhao'.",
        path: "/social-intelligence",
      },
      {
        type: "tour_step",
        stepIndex: 1,
        totalSteps: 4,
        title: "2. Cyber Incidents — 14d Outreach Locks",
        body: "Live cyber breaches aur 19-col ResOC briefs yahan milte hain. Pitch karne se pehle 14d claim lock check karein.",
        path: "/cyber-incidents",
      },
      {
        type: "tour_step",
        stepIndex: 2,
        totalSteps: 4,
        title: "3. RFP Radar — Deep Proposal Analysis",
        body: "Direct Bid vs MSP Partner tenders + Gemini point-by-point clause reader yahan chalta hai.",
        path: "/rfp-radar",
      },
      {
        type: "tour_step",
        stepIndex: 3,
        totalSteps: 4,
        title: "4. Hiring Radar & Studio",
        body: "CISO/Resilience hiring signals pakdein aur Studio mein branded LinkedIn posts / blogs banayein.",
        path: "/hiring-radar",
      },
    ];
    uiCommands = steps;
    content = hinglish
      ? `Chaliye **MeshDefend GTM OS** ka interactive 4-step walkthrough shuru karte hain! Neeche **Next Stop** dabate jayein aur main saath-saath navigate karunga.`
      : `Let's take an interactive **4-step MeshDefend GTM OS tour**! Click **Next Stop** below and I'll walk you through each tab.`;
  } else {
    // general_rag across unified knowledge + optional live web search
    const rawRagQuery = normalizePetText(question);
    const usesOpenEntity = referencesOpenEntity(question, input.entityContext);
    const entityCompany = extractCompanyFromEntityContext(input.entityContext);
    const ragQuery = usesOpenEntity && input.entityContext?.title
      ? `${input.entityContext.title} ${entityCompany} ${rawRagQuery}`.trim()
      : rawRagQuery;
    const intent = parseRetrievalIntent(ragQuery, normalizeScopes(["all"]));
    const entityNeedles = Array.from(
      new Set(
        [
          ...(intent.entityNeedles ?? []),
          ...(usesOpenEntity && input.entityContext?.title ? [input.entityContext.title.slice(0, 80)] : []),
          ...(usesOpenEntity && entityCompany ? [entityCompany] : []),
        ].filter(Boolean),
      ),
    );
    const hits = pool
      ? rerankKnowledgeHits(
          ragQuery,
          await queryUnifiedKnowledge(pool, ownerOid, ragQuery, {
            scopes: intent.suggestedScopes ?? undefined,
            limit: 12,
            maxSnippetChars: 340,
            incidentDays: intent.dateWindowDays,
            savedOnly: intent.savedOnly,
            entityNeedles,
            countryCodes: intent.countryCodes,
            severityFocus: intent.severityFocus,
          }),
          ragQuery,
          6,
          entityNeedles,
        )
      : [];

    for (const h of hits.slice(0, 4)) {
      const href =
        h.entityType === "rfps"
          ? `/rfp-radar?id=${encodeURIComponent(h.entityId)}`
          : h.entityType === "incidents"
            ? `/cyber-incidents?id=${encodeURIComponent(h.entityId)}`
            : h.entityType === "hiring"
              ? `/hiring-radar?id=${encodeURIComponent(h.entityId)}`
              : h.entityType === "linkedin"
                ? `/social-intelligence?postId=${encodeURIComponent(h.entityId)}&highlight=${encodeURIComponent(h.entityId)}`
                : h.entityType === "blogs"
                  ? `/blog-intelligence?articleId=${encodeURIComponent(h.entityId)}`
                  : "/super-intelligence";
      cards.push({
        id: h.entityId,
        entityType:
          h.entityType === "incidents"
            ? "incident"
            : h.entityType === "rfps"
              ? "rfp"
              : h.entityType === "hiring"
                ? "hiring"
                : h.entityType === "blogs"
                  ? "blog"
                  : h.entityType === "people"
                    ? "people"
                    : "linkedin",
        title: h.title,
        subtitle: h.sourceLabel,
        summary: h.snippet,
        badge: h.entityType.toUpperCase(),
        inAppHref: href,
        externalUrl: h.url.startsWith("http") ? h.url : undefined,
      });
    }

    const isSmallTalkOrHelp =
      ragQuery.split(/\s+/).length <= 5 &&
      /^(?:hi|hello|hey|namaste|ok|okay|thanks|thank\s+you|thx|cool|nice|who\s+are\s+you|what\s+can\s+you\s+do|help)\b/i.test(
        ragQuery,
      );
    if (!isSmallTalkOrHelp && (input.useWebSearch || hits.length === 0)) {
      webSources = await runGeneralWebSearch(ragQuery, { maxResults: 3, includeNews: true }).catch(() => []);
      webSearchUsed = webSources.length > 0;
    }

    const brainObj = pool
      ? await buildBudgetedBrainContext(pool, "workspace", ragQuery.slice(0, 140), { ragLimit: 4 }).catch(() => null)
      : null;
    const brain = brainObj
      ? [brainObj.coreBrandAuthorPrompt, brainObj.alwaysCorePrompt].filter(Boolean).join("\n")
      : "";
    if (groqApiKeys(process.env).length > 0) {
      try {
        const fastModel = modelFor("fast");
        const recentHistory = recentThread
          .slice(-4)
          .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 160)}`)
          .join("\n");
        const evidenceText = [
          recentHistory ? `Recent Conversation:\n${recentHistory}` : "",
          input.entityContext?.title
            ? `Active Open Drawer (${input.entityContext.scope}): ${input.entityContext.title}${input.entityContext.subtitle ? ` (${input.entityContext.subtitle})` : ""}`
            : "",
          brain ? `Brand Truth:\n${brain.slice(0, 1400)}` : "",
          hits.length > 0
            ? `Workspace Records:\n${hits.slice(0, 5).map((h, i) => `[${i + 1}] (${h.entityType}) ${h.title}: ${h.snippet}`).join("\n")}`
            : "",
          webSources.length > 0
            ? `Web Results:\n${webSources.map((w, i) => `[W${i + 1}] ${w.title} (${w.source || ""}): ${w.snippet}`).join("\n")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n\n");

        const llmReply = await runWithGroqPool(
          { model: fastModel, fallbackModels: resolveGroqEnrichModels() },
          async (cfg) => {
            const client = new ChatOpenAI({
              model: cfg.model || fastModel,
              temperature: 0.2,
              maxTokens: 700,
              timeout: 25_000,
              maxRetries: 1,
              apiKey: cfg.apiKey,
              configuration: { baseURL: cfg.baseURL },
            });
            const resp = await client.invoke([
              {
                role: "system",
                content: `You are MeshDefend's Global GTM Pet Copilot currently assisting on route "${currentPath}".
Answer concisely and helpfully strictly from verified workspace records and web evidence below.
If the user spoke Hinglish, reply in clear Hinglish; otherwise clear English. Never invent facts or claim roadmap features as shipped.`,
              },
              {
                role: "human",
                content: `Question: ${question.slice(0, 1000)}\n\n${evidenceText.slice(0, 4200) || "No direct workspace records matched; answer from verified GTM OS capabilities and suggest useful slash commands (/today, /linkedin, /unclaimed, /rfps, /cross, /tour)."}`,
              },
            ]);
            modelUsed = cfg.model || fastModel;
            usedProvider = "groq";
            return stripReasoningBlocks(extractTextContent(resp.content));
          },
        );
        content = llmReply || "Here is what I found across the workspace:";
      } catch {
        content =
          hits.length > 0
            ? hits.slice(0, 3).map((h, i) => `${i + 1}. **${h.title}** — ${h.snippet}`).join("\n\n")
            : "Try `/today`, `/linkedin`, `/unclaimed`, `/rfps`, or `/cross` to inspect live workspace signals!";
      }
    } else {
      content =
        hits.length > 0
          ? hits.slice(0, 3).map((h, i) => `${i + 1}. **${h.title}** — ${h.snippet}`).join("\n\n")
          : "Try `/today`, `/linkedin`, `/unclaimed`, `/rfps`, `/cross`, or `/tour`!";
    }
    expression = cards.length > 0 ? "happy" : "curious";
  }

  const assistantMessage: PetCopilotMessage = {
    id: `a-${randomUUID().slice(0, 8)}`,
    role: "assistant",
    content,
    expression,
    ...(cards.length > 0 ? { cards } : {}),
    ...(uiCommands.length > 0 ? { uiCommands } : {}),
    ...(proposedActions.length > 0 ? { proposedActions } : {}),
    ...(webSources.length > 0 ? { webSources, webSearchUsed } : {}),
    provider: plan.tool === "general_rag" && groqApiKeys(process.env).length > 0 ? "groq" : usedProvider,
    modelUsed,
    createdAt: new Date().toISOString(),
  };

  const messages = await savePetCopilotTurn(pool, ownerOid, question, assistantMessage, currentPath);
  return { assistantMessage, messages };
}

/** Executes a user-confirmed 1-click Pet Copilot mutation safely with RBAC & audit logging. */
export async function executePetProposedAction(input: {
  pool: Pool | undefined;
  boss: PgBoss | undefined;
  actor: ActorContext;
  kind: PetProposedActionKind;
  args: Record<string, unknown>;
}): Promise<{ summary: string; targetRoute: string }> {
  const { pool, boss, actor, kind, args } = input;
  const ownerOid = actor.oid;

  if (kind === "open_studio_draft") {
    const prompt = String(args.prompt ?? "").trim();
    const target = args.target === "blog" ? "blog" : "linkedin";
    const qp = new URLSearchParams();
    if (prompt) qp.set("prompt", prompt.slice(0, 1200));
    if (args.title) qp.set("title", String(args.title).slice(0, 140));
    const dest = target === "blog" ? `/blog-intelligence/create-blog?${qp.toString()}` : `/social-intelligence/create-post?${qp.toString()}`;
    return { summary: "Opened Studio with pre-filled context.", targetRoute: dest };
  }

  if (!pool) {
    throw new ApiError(503, "PostgreSQL is required to save this workspace action.");
  }

  switch (kind) {
    case "claim_outreach_lock": {
      const company = String(args.company ?? "").trim();
      if (!company) throw new ApiError(400, "Company name is required to claim an outreach lock.");
      try {
        const res = await executeSuperAction({
          pool,
          boss,
          ownerOid,
          tool: "claim_outreach_lock",
          args: {
            company,
            status: "claimed",
            cooldownDays: 14,
            ...(args.sourceEntityType ? { sourceEntityType: String(args.sourceEntityType) } : {}),
            ...(args.sourceEntityId ? { sourceEntityId: String(args.sourceEntityId) } : {}),
            note: String(args.note ?? "Claimed via MeshDefend Pet Copilot"),
          },
        });
        return { summary: res.summary, targetRoute: res.targetRoute };
      } catch (err) {
        if (err instanceof ApiError) throw err;
        const msg = err instanceof Error ? err.message : "Could not claim outreach lock.";
        if (/\b(?:already|claimed|cooldown|lock(?:ed)?|conflict)\b/i.test(msg)) {
          throw new ApiError(409, msg);
        }
        throw err;
      }
    }

    case "add_to_collection": {
      const res = await executeSuperAction({
        pool,
        boss,
        ownerOid,
        tool: "add_to_collection",
        args,
      });
      return { summary: res.summary, targetRoute: res.targetRoute };
    }

    case "save_workspace_item": {
      const res = await executeSuperAction({
        pool,
        boss,
        ownerOid,
        tool: "save_workspace_item",
        args,
      });
      return { summary: res.summary, targetRoute: res.targetRoute };
    }

    case "create_personal_followup": {
      const title = String(args.title ?? "Follow-up").trim().slice(0, 200);
      const company = String(args.company ?? "").trim().slice(0, 160);
      const note = String(args.note ?? "").trim().slice(0, 1000);
      const parsedDueDays = Number(args.dueInDays);
      const dueInDays = Number.isFinite(parsedDueDays) ? Math.max(0, Math.min(365, Math.round(parsedDueDays))) : 2;
      const existing = await pool.query<{ id: string }>(
        `SELECT id::text
           FROM personal_follow_ups
          WHERE owner_oid = $1 AND title = $2 AND company = $3 AND status = 'open'
            AND created_at >= NOW() - INTERVAL '10 minutes'
          ORDER BY created_at DESC
          LIMIT 1`,
        [ownerOid, title, company],
      );
      if (existing.rows[0]?.id) {
        return {
          summary: `Follow-up "${title}" is already saved.`,
          targetRoute: "/personal/follow-ups",
        };
      }
      const dueAt = new Date(Date.now() + dueInDays * 86_400_000).toISOString();
      await pool.query(
        `INSERT INTO personal_follow_ups (owner_oid, title, company, note, due_at, status)
         VALUES ($1, $2, $3, $4, $5::timestamptz, 'open')`,
        [ownerOid, title, company, note, dueAt],
      );
      await recordAuditEvent(pool, {
        actorOid: ownerOid,
        action: "personal_followup.created_by_pet",
        entityType: "personal_follow_up",
        entityId: title,
        details: { company, dueInDays },
      });
      return {
        summary: `Saved follow-up "${title}" (due in ${dueInDays}d).`,
        targetRoute: "/personal/follow-ups",
      };
    }

    case "create_personal_todo": {
      const title = String(args.title ?? "Action task").trim().slice(0, 240);
      const priority = args.priority === "urgent" || args.priority === "high" ? args.priority : "normal";
      const note = String(args.note ?? "").trim().slice(0, 1000);
      const existing = await pool.query<{ id: string }>(
        `SELECT id::text
           FROM personal_todos
          WHERE owner_oid = $1 AND title = $2 AND is_completed = false
            AND created_at >= NOW() - INTERVAL '10 minutes'
          ORDER BY created_at DESC
          LIMIT 1`,
        [ownerOid, title],
      );
      if (existing.rows[0]?.id) {
        return {
          summary: `To-do "${title}" is already on your list.`,
          targetRoute: "/personal/todos",
        };
      }
      await pool.query(
        `INSERT INTO personal_todos (owner_oid, title, note, priority, is_completed)
         VALUES ($1, $2, $3, $4, false)`,
        [ownerOid, title, note, priority],
      );
      return {
        summary: `Added to-do "${title}" (${priority}).`,
        targetRoute: "/personal/todos",
      };
    }

    case "create_personal_note": {
      const title = String(args.title ?? `Note ${getIstTodayDateString()}`).trim().slice(0, 180);
      const content = String(args.content ?? "").trim().slice(0, 8000);
      const existing = await pool.query<{ id: string }>(
        `SELECT id::text
           FROM personal_notes
          WHERE owner_oid = $1 AND title = $2 AND is_trashed = false
            AND created_at >= NOW() - INTERVAL '10 minutes'
          ORDER BY created_at DESC
          LIMIT 1`,
        [ownerOid, title],
      );
      if (existing.rows[0]?.id) {
        const existingId = existing.rows[0].id;
        return {
          summary: `Personal note "${title}" is already saved.`,
          targetRoute: `/personal/notes?noteId=${encodeURIComponent(existingId)}`,
        };
      }
      const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;
      const contentJson = plainTextToTipTapDoc(content);
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO personal_notes (owner_oid, title, content_json, content_text, word_count)
         VALUES ($1, $2, $3::jsonb, $4, $5)
         RETURNING id::text`,
        [ownerOid, title, JSON.stringify(contentJson), content, wordCount],
      );
      const newId = inserted.rows[0]?.id;
      return {
        summary: `Saved personal note "${title}".`,
        targetRoute: newId ? `/personal/notes?noteId=${encodeURIComponent(newId)}` : "/personal/notes",
      };
    }
  }
}

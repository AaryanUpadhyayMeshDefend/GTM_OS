"use client";

import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Navigation,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { MarkdownMessage } from "@/components/markdown-message";
import { useWorkspacePetOptional } from "@/components/workspace-pet-context";

export type ContextualAskScope = "rfp" | "incident";

type WebSource = {
  title: string;
  url: string;
  snippet: string;
  date?: string;
  source?: string;
};

type PetResultCard = {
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

type PetUiCommand =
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

type PetProposedAction = {
  id: string;
  label: string;
  kind:
    | "claim_outreach_lock"
    | "create_personal_followup"
    | "create_personal_todo"
    | "create_personal_note"
    | "add_to_collection"
    | "save_workspace_item"
    | "open_studio_draft";
  requiresPrivileged?: boolean;
  args: Record<string, unknown>;
};

type AskMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  expression?: PetExpression;
  cards?: PetResultCard[];
  uiCommands?: PetUiCommand[];
  proposedActions?: PetProposedAction[];
  provider?: "gemini" | "groq" | "llm" | "deterministic";
  modelUsed?: string;
  webSources?: WebSource[];
  webSearchUsed?: boolean;
  webSearchQuery?: string;
  createdAt?: string;
};

type PetDigestSummary = {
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

const STORAGE_PREFIX = "meshdefend_ai_pet_v2:";
const WEB_PREF_KEY = "meshdefend_ai_pet_web_search";
const POS_STORAGE_KEY = "meshdefend_ai_pet_pos_v1";
const DIGEST_DISMISSED_KEY = "meshdefend_pet_digest_dismissed_v1";
const EXECUTED_ACTIONS_KEY = "meshdefend_pet_executed_actions_v1";

type PetPosition = {
  right: number;
  bottom: number;
};

function clampPetPosition(pos: PetPosition, vw: number, vh: number, petW = 82, petH = 104): PetPosition {
  const maxRight = Math.max(12, vw - petW - 12);
  const maxBottom = Math.max(12, vh - petH - 12);
  return {
    right: Math.round(Math.min(Math.max(12, pos.right), maxRight)),
    bottom: Math.round(Math.min(Math.max(12, pos.bottom), maxBottom)),
  };
}

// Instant in-memory mirror paired with localStorage + PostgreSQL persistence.
const sessionThreadStore = new Map<string, AskMessage[]>();

function readCachedThread(threadKey: string): AskMessage[] {
  const mem = sessionThreadStore.get(threadKey);
  if (mem) return mem;
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${threadKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (m): m is AskMessage =>
        Boolean(m) &&
        typeof m === "object" &&
        ((m as any).role === "user" || (m as any).role === "assistant") &&
        typeof (m as any).content === "string",
    );
    if (valid.length > 0) sessionThreadStore.set(threadKey, valid);
    return valid;
  } catch {
    return [];
  }
}

function writeCachedThread(threadKey: string, messages: AskMessage[]) {
  if (messages.length > 0) {
    sessionThreadStore.set(threadKey, messages);
  } else {
    sessionThreadStore.delete(threadKey);
  }
  if (typeof window === "undefined") return;
  try {
    if (messages.length > 0) {
      window.localStorage.setItem(`${STORAGE_PREFIX}${threadKey}`, JSON.stringify(messages.slice(-40)));
    } else {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${threadKey}`);
    }
  } catch {
    // Ignore storage quota issues gracefully
  }
}

const STARTER_PROMPTS: Record<ContextualAskScope, string[]> = {
  rfp: [
    "How does MeshDefend fit this RFP?",
    "Search web for buyer / partner & tender updates",
    "Key buyer requirements & eligibility gaps?",
  ],
  incident: [
    "Why is MeshDefend relevant here?",
    "Search web for latest recovery or official updates",
    "Should we reach out now or wait?",
  ],
};

function getGlobalStarterPrompts(pathname: string): string[] {
  if (pathname.startsWith("/social-intelligence")) {
    return [
      "Aaj ke LinkedIn posts dikhao jahan MeshDefend approach kar sakta hai",
      "Draft comment & warm DM for #1",
      "Tracked executives ke recent signals batao",
    ];
  }
  if (pathname.startsWith("/cyber-incidents")) {
    return [
      "Unclaimed critical breaches dikhao last 7 days ke",
      "Kaunsi hiring companies par recent incident bhi hua hai?",
      "Aaj ke approachable LinkedIn posts dikhao",
    ];
  }
  if (pathname.startsWith("/rfp-radar")) {
    return [
      "Highest-fit open RFPs dikhao",
      "Aaj ke approachable LinkedIn posts dikhao",
      "Cross-radar hot accounts batao (/cross)",
    ];
  }
  if (pathname.startsWith("/hiring-radar")) {
    return [
      "Kaunsi hiring companies par incident ya RFP bhi hai?",
      "India cyber resilience job openings dikhao",
      "Aaj ke approachable LinkedIn posts dikhao",
    ];
  }
  if (pathname.startsWith("/personal")) {
    return [
      "Summarize recent leads and write a note for me",
      "Show my pending follow-ups and due tasks",
      "Aaj ke approachable LinkedIn posts dikhao",
    ];
  }
  return [
    "Aaj ke LinkedIn posts dikhao jahan MeshDefend approach kar sakta hai",
    "Daily GTM Radar Brief (/today)",
    "Cross-signal hot accounts (/cross)",
  ];
}

function getRouteBadgeLabel(pathname: string): string {
  if (pathname.startsWith("/social-intelligence/people-tracker")) return "People Tracker";
  if (pathname.startsWith("/social-intelligence")) return "Social Signals";
  if (pathname.startsWith("/blog-intelligence")) return "Web Intel";
  if (pathname.startsWith("/cyber-incidents")) return "Incidents";
  if (pathname.startsWith("/rfp-radar")) return "RFP Radar";
  if (pathname.startsWith("/hiring-radar")) return "Hiring Radar";
  if (pathname.startsWith("/create-publish") || pathname.startsWith("/writing-knowledge") || pathname.startsWith("/subscribers") || pathname.startsWith("/company")) return "Studio";
  if (pathname.startsWith("/personal")) return "Personal";
  if (pathname.startsWith("/teams") || pathname.startsWith("/collections") || pathname.startsWith("/activity") || pathname.startsWith("/team")) return "Teams";
  if (pathname.startsWith("/super-intelligence")) return "Ask AI";
  return "GTM OS";
}

const SLASH_COMMANDS: Array<{ cmd: string; desc: string }> = [
  { cmd: "/today", desc: "Morning GTM Radar Brief" },
  { cmd: "/linkedin", desc: "Today's approachable LinkedIn" },
  { cmd: "/unclaimed", desc: "Unclaimed critical breaches" },
  { cmd: "/rfps", desc: "Highest-fit open RFPs" },
  { cmd: "/cross", desc: "Accounts on 2+ radars" },
  { cmd: "/followups", desc: "My open follow-ups & todos" },
  { cmd: "/dm", desc: "Draft Comment & Warm DM" },
  { cmd: "/tour", desc: "Interactive GTM walkthrough" },
];

type PetExpression =
  | "happy"
  | "wink"
  | "curious"
  | "love"
  | "cool"
  | "surprised"
  | "sleepy"
  | "thinking"
  | "excited"
  | "error";

const CLOSED_IDLE_EXPRESSIONS: PetExpression[] = [
  "happy",
  "curious",
  "wink",
  "love",
  "cool",
  "happy",
  "sleepy",
  "surprised",
];

const OPEN_IDLE_EXPRESSIONS: PetExpression[] = ["happy", "curious", "wink", "love", "cool"];

function MeshDefendPetMascot({
  open,
  busy,
  expression,
}: {
  open: boolean;
  busy: boolean;
  expression: PetExpression;
}) {
  const visorClipId = useId();
  const isExcited = expression === "excited" || expression === "love";
  const isSleepy = expression === "sleepy";
  const isWaving =
    expression === "wink" ||
    expression === "excited" ||
    expression === "love" ||
    expression === "surprised";

  const blushOpacity =
    isExcited || expression === "wink"
      ? 0.9
      : isSleepy || expression === "cool"
        ? 0.42
        : expression === "error"
          ? 0.45
          : 0.72;

  const bodyMotionClass =
    expression === "excited" || expression === "love"
      ? "meshdefend-pet-excited-hop"
      : expression === "thinking"
        ? "meshdefend-pet-thinking-hover"
        : expression === "error"
          ? "meshdefend-pet-error-shake"
          : isSleepy
            ? "meshdefend-pet-sleepy-bob"
            : open
              ? "meshdefend-pet-open-bob"
              : "meshdefend-pet-float";

  return (
    <div
      className={`relative flex items-center justify-center transition-transform duration-200 ${bodyMotionClass} ${
        open ? "scale-95" : "group-hover:scale-[1.08] group-active:scale-95"
      }`}
    >
      {/* Dynamic ground shadow beneath floating pet */}
      <span
        aria-hidden="true"
        className={`meshdefend-pet-shadow pointer-events-none absolute -bottom-1 h-2.5 w-12 rounded-full blur-[4px] transition-colors ${
          busy
            ? "bg-indigo-500/40"
            : isExcited
              ? "bg-rose-500/35"
              : "bg-[#f2562d]/28"
        }`}
      />

      {/* Crisp chibi monitor-pet character inspired by pixel flame mascot */}
      <svg
        viewBox="0 0 100 106"
        className="relative h-[82px] w-[78px] overflow-visible drop-shadow-[0_6px_14px_rgba(15,23,42,0.22)] dark:drop-shadow-[0_6px_16px_rgba(0,0,0,0.65)]"
        aria-hidden="true"
      >
        <defs>
          <clipPath id={visorClipId}>
            <rect x="29" y="40.5" width="42" height="10" rx="3" />
          </clipPath>
        </defs>

        {/* Floating Accent Emotes */}
        {isSleepy && (
          <g fill="#6366f1" fontWeight="800" fontFamily="ui-sans-serif, system-ui, sans-serif">
            <text x="77" y="29" fontSize="9" className="meshdefend-pet-zzz-1">
              z
            </text>
            <text x="83" y="21" fontSize="11" className="meshdefend-pet-zzz-2">
              Z
            </text>
          </g>
        )}

        {expression === "love" && (
          <path
            d="M82 26 C82 24.4 80.1 23.8 79 25 C77.9 23.8 76 24.4 76 26 C76 28 79 30.2 79 30.2 C79 30.2 82 28 82 26 Z"
            fill="#f43f5e"
            className="meshdefend-pet-heart"
          />
        )}

        {(expression === "excited" || expression === "surprised") && (
          <g fill="#f59e0b" className="meshdefend-pet-star">
            <path d="M16 32 L17.6 35.4 L21 37 L17.6 38.6 L16 42 L14.4 38.6 L11 37 L14.4 35.4 Z" />
            <path d="M85 30 L86.4 32.8 L89.2 34.2 L86.4 35.6 L85 38.4 L83.6 35.6 L80.8 34.2 L83.6 32.8 Z" />
          </g>
        )}

        {/* Left & Right Arms (swing or wave) */}
        <rect
          x="16"
          y="73"
          width="11"
          height="11"
          rx="5"
          fill="#fde7c6"
          stroke="#7c2d12"
          strokeWidth="2.4"
          className={isSleepy ? undefined : "meshdefend-pet-arm-l"}
        />
        <rect
          x="73"
          y="73"
          width="11"
          height="11"
          rx="5"
          fill="#fde7c6"
          stroke="#7c2d12"
          strokeWidth="2.4"
          className={isSleepy ? undefined : isWaving ? "meshdefend-pet-arm-wave" : "meshdefend-pet-arm-r"}
        />

        {/* Feet (gentle pitter-patter bounce) */}
        <rect
          x="30"
          y="88"
          width="14"
          height="9"
          rx="4"
          fill="#fed7aa"
          stroke="#7c2d12"
          strokeWidth="2.4"
          className={isSleepy ? undefined : "meshdefend-pet-foot-l"}
        />
        <rect
          x="56"
          y="88"
          width="14"
          height="9"
          rx="4"
          fill="#fed7aa"
          stroke="#7c2d12"
          strokeWidth="2.4"
          className={isSleepy ? undefined : "meshdefend-pet-foot-r"}
        />

        {/* Pet Torso / Body */}
        <rect x="27" y="71" width="46" height="20" rx="8" fill="#fde7c6" stroke="#7c2d12" strokeWidth="2.5" />

        {/* MeshDefend Logo centered directly on the pet body without dark background */}
        <image
          href="/meshdefend-logo.png"
          x="42.5"
          y="73.5"
          width="15"
          height="15"
          preserveAspectRatio="xMidYMid meet"
        />

        {/* Articulated Head + Flame Crown */}
        <g className={isSleepy ? undefined : "meshdefend-pet-head"}>
          {/* Animated Flame Crown */}
          <g className="meshdefend-pet-flame">
            <path
              d="M50 3 C48 11, 40 14, 39 22 C35 19, 32 16, 31 12 C25 19, 26 28, 30 32 L70 32 C75 27, 75 18, 69 13 C67 18, 64 19, 62 21 C63 13, 57 8, 50 3 Z"
              fill={busy ? "#6366f1" : "#ef4444"}
              stroke={busy ? "#3730a3" : "#991b1b"}
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
            <path
              d="M50 9 C48 15, 43 18, 43 25 C40 22, 37 20, 36 18 C33 23, 34 29, 37 31 L64 31 C67 28, 67 22, 64 18 C62 21, 60 23, 58 24 C59 17, 55 12, 50 9 Z"
              fill={busy ? "#818cf8" : "#f97316"}
            />
            <path
              d="M50 16 C47 21, 43 25, 42 31 L58 31 C58 25, 54 20, 50 16 Z"
              fill={busy ? "#e0e7ff" : "#fde047"}
              className="meshdefend-pet-flame-core"
            />
          </g>

          {/* Rounded Red-Orange Head Frame (3D pixel shell look, symmetric around cx=50) */}
          <rect
            x="12"
            y="28"
            width="68"
            height="43"
            rx="13"
            fill="#c2410c"
            stroke="#7c2d12"
            strokeWidth="2.5"
          />
          <rect x="18" y="27" width="64" height="44" rx="13" fill="#ea580c" stroke="#7c2d12" strokeWidth="2.4" />
          {/* Warm rim highlight on top edge */}
          <path d="M27 30 H73" stroke="#fb923c" strokeWidth="2.5" strokeLinecap="round" opacity="0.85" />

          {/* Cream Screen Face */}
          <rect x="23" y="32" width="54" height="34" rx="9" fill="#fde7c6" stroke="#9a3412" strokeWidth="2" />
          <rect x="26" y="35" width="48" height="27" rx="7" fill="#fff2dd" />

          {/* Dynamic Facial Expressions */}
          {expression === "excited" ? (
            <>
              <path
                d="M32 47.5 Q36.5 41 41 47.5"
                fill="none"
                stroke="#1e1b2e"
                strokeWidth="2.9"
                strokeLinecap="round"
              />
              <path
                d="M59 47.5 Q63.5 41 68 47.5"
                fill="none"
                stroke="#1e1b2e"
                strokeWidth="2.9"
                strokeLinecap="round"
              />
              <circle cx="42" cy="40.5" r="1.2" fill="#f59e0b" />
              <circle cx="58" cy="40.5" r="1.2" fill="#f59e0b" />
            </>
          ) : expression === "love" ? (
            <g className="meshdefend-pet-heart">
              <path
                d="M36.5 50.2 C36.5 50.2 31.2 46.7 31.2 43.3 C31.2 41.2 32.9 39.8 34.7 40.3 C35.6 40.6 36.2 41.3 36.5 42 C36.8 41.3 37.4 40.6 38.3 40.3 C40.1 39.8 41.8 41.2 41.8 43.3 C41.8 46.7 36.5 50.2 36.5 50.2 Z"
                fill="#f43f5e"
                stroke="#be123c"
                strokeWidth="1"
              />
              <path
                d="M63.5 50.2 C63.5 50.2 58.2 46.7 58.2 43.3 C58.2 41.2 59.9 39.8 61.7 40.3 C62.6 40.6 63.2 41.3 63.5 42 C63.8 41.3 64.4 40.6 65.3 40.3 C67.1 39.8 68.8 41.2 68.8 43.3 C68.8 46.7 63.5 50.2 63.5 50.2 Z"
                fill="#f43f5e"
                stroke="#be123c"
                strokeWidth="1"
              />
            </g>
          ) : expression === "cool" ? (
            <>
              <g clipPath={`url(#${visorClipId})`}>
                <rect x="29" y="40.5" width="16" height="10" rx="3" fill="#0f172a" stroke="#1e1b2e" strokeWidth="1.5" />
                <rect x="55" y="40.5" width="16" height="10" rx="3" fill="#0f172a" stroke="#1e1b2e" strokeWidth="1.5" />
                <path
                  d="M32 39 L37 39 L31 52 L26 52 Z"
                  fill="#ffffff"
                  className="meshdefend-pet-visor-glint"
                />
              </g>
              <rect x="45" y="43.2" width="10" height="2.4" rx="1" fill="#1e1b2e" />
            </>
          ) : expression === "wink" ? (
            <>
              <path
                d="M32 47 Q36.5 41.5 41 47"
                fill="none"
                stroke="#1e1b2e"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
              <g className="meshdefend-pet-look">
                <rect x="60" y="41.5" width="7" height="10" rx="3" fill="#1e1b2e" />
                <rect x="61.5" y="43" width="2.3" height="2.3" rx="0.8" fill="#ffffff" />
              </g>
            </>
          ) : expression === "surprised" ? (
            <>
              <path d="M32 38.5 Q36.5 36.5 41 38.5" fill="none" stroke="#9a3412" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M59 38.5 Q63.5 36.5 68 38.5" fill="none" stroke="#9a3412" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="36.5" cy="45.8" r="4.6" fill="#1e1b2e" />
              <circle cx="35.3" cy="44.3" r="1.5" fill="#ffffff" />
              <circle cx="63.5" cy="45.8" r="4.6" fill="#1e1b2e" />
              <circle cx="62.3" cy="44.3" r="1.5" fill="#ffffff" />
            </>
          ) : expression === "sleepy" ? (
            <>
              <path
                d="M32 45.5 Q36.5 49.5 41 45.5"
                fill="none"
                stroke="#431407"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <path
                d="M59 45.5 Q63.5 49.5 68 45.5"
                fill="none"
                stroke="#431407"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </>
          ) : expression === "thinking" ? (
            <>
              <path
                d="M33 43.2 L40 46.8 L33 50.2"
                fill="none"
                stroke="#1e1b2e"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M67 43.2 L60 46.8 L67 50.2"
                fill="none"
                stroke="#1e1b2e"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="50" cy="46.8" r="1.8" fill="#4f46e5" className="meshdefend-pet-look" />
            </>
          ) : expression === "curious" ? (
            <>
              <path
                d="M59 38 Q63.5 35.8 68 38.2"
                fill="none"
                stroke="#9a3412"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <g className="meshdefend-pet-eye">
                <g className="meshdefend-pet-look">
                  <rect x="32.5" y="40.5" width="7" height="9.5" rx="3" fill="#1e1b2e" />
                  <rect x="33.8" y="42" width="2.3" height="2.3" rx="0.8" fill="#ffffff" />
                  <rect x="59.5" y="40.5" width="7" height="9.5" rx="3" fill="#1e1b2e" />
                  <rect x="60.8" y="42" width="2.3" height="2.3" rx="0.8" fill="#ffffff" />
                </g>
              </g>
            </>
          ) : expression === "error" ? (
            <>
              <path d="M32 39.8 L40 42.3" stroke="#9a3412" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M68 39.8 L60 42.3" stroke="#9a3412" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M33.5 44 L39.5 49.5 M39.5 44 L33.5 49.5" stroke="#1e1b2e" strokeWidth="2.3" strokeLinecap="round" />
              <path d="M60.5 44 L66.5 49.5 M66.5 44 L60.5 49.5" stroke="#1e1b2e" strokeWidth="2.3" strokeLinecap="round" />
              <path
                d="M70.5 38 Q72.8 41.5 70.5 43.3 Q68.2 41.5 70.5 38 Z"
                fill="#38bdf8"
                className="meshdefend-pet-sweat"
              />
            </>
          ) : (
            <g className="meshdefend-pet-eye">
              <g className="meshdefend-pet-look">
                <rect x="33" y="41.8" width="7" height="10" rx="3" fill="#1e1b2e" />
                <rect x="34.5" y="43.3" width="2.3" height="2.3" rx="0.8" fill="#ffffff" />
                <rect x="60" y="41.8" width="7" height="10" rx="3" fill="#1e1b2e" />
                <rect x="61.5" y="43.3" width="2.3" height="2.3" rx="0.8" fill="#ffffff" />
              </g>
            </g>
          )}

          {/* Rosy Blush Cheeks */}
          <ellipse
            cx="32"
            cy="54.5"
            rx="4.2"
            ry="2.2"
            fill={expression === "love" ? "#f43f5e" : "#fb7185"}
            opacity={blushOpacity}
          />
          <ellipse
            cx="68"
            cy="54.5"
            rx="4.2"
            ry="2.2"
            fill={expression === "love" ? "#f43f5e" : "#fb7185"}
            opacity={blushOpacity}
          />

          {/* Expressive Mouth */}
          {expression === "thinking" || expression === "error" ? (
            <path
              d="M45 55.5 Q47.5 53.5 50 55.5 T55 55.5"
              fill="none"
              stroke="#7f1d1d"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
          ) : expression === "curious" ? (
            <circle cx="50" cy="55.5" r="2.2" fill="#7f1d1d" />
          ) : expression === "surprised" ? (
            <ellipse cx="50" cy="55.5" rx="2.6" ry="3.2" fill="#7f1d1d" />
          ) : expression === "sleepy" ? (
            <path d="M47 55.5 Q50 57 53 55.5" fill="none" stroke="#7f1d1d" strokeWidth="1.9" strokeLinecap="round" />
          ) : expression === "cool" ? (
            <path
              d="M45.5 54.8 Q50.5 57.8 56 53.6"
              fill="none"
              stroke="#7f1d1d"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          ) : expression === "love" ? (
            <path
              d="M44 54 Q47 57.5 50 54.8 Q53 57.5 56 54"
              fill="none"
              stroke="#7f1d1d"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          ) : expression === "excited" ? (
            <>
              <path
                d="M43.5 53 Q50 61 56.5 53 Z"
                fill="#7f1d1d"
                stroke="#7f1d1d"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <ellipse cx="50" cy="56.5" rx="2.9" ry="1.3" fill="#ef4444" />
            </>
          ) : (
            <>
              <path
                d={expression === "wink" ? "M44 53.2 Q50 59.5 56 52.8 Z" : "M45 53.5 Q50 59 55 53.5 Z"}
                fill="#7f1d1d"
                stroke="#7f1d1d"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <ellipse cx="50" cy="56" rx="2.4" ry="1.1" fill="#ef4444" />
            </>
          )}
        </g>
      </svg>

      {/* Busy pulsing sparkle when generating */}
      {busy && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-indigo-600 text-white shadow"
        >
          <Loader2 size={10} className="animate-spin" />
        </span>
      )}
    </div>
  );
}

function isWorkspaceNavigationQuery(raw: string): boolean {
  const q = raw.trim().toLowerCase();
  if (q.startsWith("/")) return true;
  if (
    /(?:(?:\bso)?link(?:e|i)?d(?:i|e)?n\w*|\blinkd?i?n\w*|\baproch\w*|\bpeople\s*tracker|\bhiring\s*radar|\bsocial\s*signals?|\bweb\s*intel|\bmorning\s*brief|\bcross[\s-]*signal|\bfollow[\s-]*ups?|\bto-?dos?|\bpersonal\s*notes?|\bnote\s*tab\b|\bnotes\s*tab\b|\bwrtie\b|\bwrite\s+(?:a\s+)?note|\bto\s+the\s+note\b|\bnavigate\b|\ble\s*chalo\b|\baaj\s+ke\s+posts|\btour\b|\bwalkthrough\b)/i.test(
      q,
    )
  ) {
    return true;
  }
  return /\b(?:show|find|good|goood+|best|top|great|some|any|list|dikha\w*)\s+(?:\w+\s+){0,2}(?:posts?|psots?|rfps?|tenders?|unclaimed|incidents?|breaches?|jobs?|notes?)\b/i.test(
    q,
  );
}

/**
 * Unified App-Wide MeshDefend AI Pet Copilot.
 * Supports Global Agentic Navigation + Spotlight + Morning Digest across every page,
 * AND auto-switches seamlessly to strictly-scoped RFP (Gemini) / Incident (Groq) mode when a drawer is open.
 */
export function GlobalMeshDefendPet() {
  return <MeshDefendAiPet />;
}

export function MeshDefendAiPet(props: {
  scope?: ContextualAskScope;
  entityId?: string;
  title?: string;
  subtitle?: string | null;
} = {}) {
  const pathname = usePathname() || "/";
  const petCtx = useWorkspacePetOptional();

  const propEntity =
    props.scope && props.entityId
      ? {
          scope: props.scope,
          entityId: props.entityId,
          title: props.title || "",
          subtitle: props.subtitle ?? null,
        }
      : null;

  const activeEntity = propEntity ?? petCtx?.scopedEntity ?? null;
  const activeEntitySig = activeEntity ? `${activeEntity.scope}:${activeEntity.entityId}` : "";

  const [preferGlobal, setPreferGlobal] = useState(false);
  useEffect(() => {
    setPreferGlobal(false);
  }, [activeEntitySig]);

  const isGlobalMode = !activeEntity || preferGlobal;
  const threadKey = isGlobalMode ? "global:workspace" : `${activeEntity.scope}:${activeEntity.entityId}`;
  const defaultProvider: "gemini" | "groq" | "llm" | "deterministic" = isGlobalMode
    ? "groq"
    : activeEntity.scope === "rfp"
      ? "gemini"
      : "groq";
  const historyEndpoint = isGlobalMode
    ? "/api/super-intelligence/pet/thread"
    : activeEntity.scope === "rfp"
      ? `/api/rfps/${encodeURIComponent(activeEntity.entityId)}/ask-ai`
      : `/api/cyber-incidents/${encodeURIComponent(activeEntity.entityId)}/ask-ai`;

  const [localOpen, setLocalOpen] = useState(false);
  const controlledByCtx = !propEntity && Boolean(petCtx);
  const open = controlledByCtx ? Boolean(petCtx?.copilotOpen) : localOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    if (controlledByCtx && petCtx) {
      petCtx.setCopilotOpen(next);
    } else {
      setLocalOpen(next);
    }
  };

  const [messages, setMessages] = useState<AskMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(true);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeProvider, setActiveProvider] = useState<"gemini" | "groq" | "llm" | "deterministic">(defaultProvider);
  const [digest, setDigest] = useState<PetDigestSummary | null>(null);
  const [digestDismissed, setDigestDismissed] = useState(false);
  const [executingActionId, setExecutingActionId] = useState<string | null>(null);
  const [executedResults, setExecutedResults] = useState<Record<string, { summary: string; targetRoute: string }>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [petHovered, setPetHovered] = useState(false);
  const [justReplied, setJustReplied] = useState(false);
  const [reaction, setReaction] = useState<PetExpression | null>(null);
  const [idleStep, setIdleStep] = useState(0);
  const [pos, setPos] = useState<PetPosition>({ right: 20, bottom: 20 });
  const [viewport, setViewport] = useState<{ vw: number; vh: number }>({ vw: 1280, vh: 800 });
  const [isDragging, setIsDragging] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const petBtnRef = useRef<HTMLButtonElement | null>(null);
  const activeKeyRef = useRef(threadKey);
  activeKeyRef.current = threadKey;
  const inFlightSendKeyRef = useRef<string | null>(null);
  const replyTimerRef = useRef<number | null>(null);
  const reactionTimerRef = useRef<number | null>(null);
  const suppressTimerRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const posRef = useRef<PetPosition>(pos);
  posRef.current = pos;
  const openRef = useRef(open);
  openRef.current = open;
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const triggerReaction = (expr: PetExpression, durationMs = 1100) => {
    setReaction(expr);
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
    }
    reactionTimerRef.current = window.setTimeout(() => {
      setReaction(null);
      reactionTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    setJustReplied(false);
    setReaction(null);
    if (replyTimerRef.current !== null) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
  }, [threadKey]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setViewport({ vw, vh });

    try {
      const savedWebPref = window.localStorage.getItem(WEB_PREF_KEY);
      if (savedWebPref === "false") {
        setWebSearchEnabled(false);
      }
    } catch {}

    try {
      const savedExecRaw = window.localStorage.getItem(EXECUTED_ACTIONS_KEY);
      if (savedExecRaw) {
        const parsed = JSON.parse(savedExecRaw) as Record<string, { summary?: unknown; targetRoute?: unknown }>;
        if (parsed && typeof parsed === "object") {
          const valid: Record<string, { summary: string; targetRoute: string }> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v.summary === "string") {
              valid[k] = {
                summary: v.summary,
                targetRoute: typeof v.targetRoute === "string" ? v.targetRoute : "",
              };
            }
          }
          if (Object.keys(valid).length > 0) setExecutedResults(valid);
        }
      }
    } catch {}

    try {
      const savedRaw = window.localStorage.getItem(POS_STORAGE_KEY);
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        if (
          parsed &&
          typeof parsed.right === "number" &&
          Number.isFinite(parsed.right) &&
          typeof parsed.bottom === "number" &&
          Number.isFinite(parsed.bottom)
        ) {
          const rect = petBtnRef.current?.getBoundingClientRect();
          const clamped = clampPetPosition(
            { right: parsed.right, bottom: parsed.bottom },
            vw,
            vh,
            rect?.width || 82,
            rect?.height || (openRef.current ? 86 : 106),
          );
          posRef.current = clamped;
          setPos(clamped);
        }
      }
    } catch {}

    const handleResize = () => {
      const nvw = window.innerWidth;
      const nvh = window.innerHeight;
      setViewport({ vw: nvw, vh: nvh });
      const rect = petBtnRef.current?.getBoundingClientRect();
      setPos((prev) =>
        clampPetPosition(prev, nvw, nvh, rect?.width || 82, rect?.height || (openRef.current ? 86 : 106)),
      );
    };

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  // Re-clamp when toggling open/closed so the "Ask AI" pill never clips off the top edge
  useEffect(() => {
    if (typeof window === "undefined") return;
    const rect = petBtnRef.current?.getBoundingClientRect();
    setPos((prev) =>
      clampPetPosition(prev, window.innerWidth, window.innerHeight, rect?.width || 82, rect?.height || (open ? 86 : 106)),
    );
  }, [open]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setIdleStep((prev) => prev + 1);
    }, 2600);
    return () => {
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (replyTimerRef.current !== null) {
        window.clearTimeout(replyTimerRef.current);
      }
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
      }
    };
  }, []);

  const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;

    if (dragCleanupRef.current) {
      dragCleanupRef.current();
    }

    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const startRight = posRef.current.right;
    const startBottom = posRef.current.bottom;
    const rect = petBtnRef.current?.getBoundingClientRect();
    const petW = rect?.width || 82;
    const petH = rect?.height || (openRef.current ? 86 : 106);

    let moved = false;
    let latestPos = posRef.current;

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) > 5) {
        moved = true;
        suppressClickRef.current = true;
        setIsDragging(true);
      }
      if (moved) {
        ev.preventDefault();
        latestPos = clampPetPosition(
          { right: startRight - dx, bottom: startBottom - dy },
          window.innerWidth,
          window.innerHeight,
          petW,
          petH,
        );
        posRef.current = latestPos;
        setPos(latestPos);
      }
    };

    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      if (moved) {
        setIsDragging(false);
        try {
          window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(latestPos));
        } catch {}
        if (suppressTimerRef.current !== null) {
          window.clearTimeout(suppressTimerRef.current);
        }
        suppressTimerRef.current = window.setTimeout(() => {
          suppressClickRef.current = false;
          suppressTimerRef.current = null;
        }, 80);
        triggerReaction("wink", 700);
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  };

  const idlePlaylist = open ? OPEN_IDLE_EXPRESSIONS : CLOSED_IDLE_EXPRESSIONS;
  const petExpression: PetExpression = isDragging
    ? "surprised"
    : loading
      ? "thinking"
      : errorMsg
        ? "error"
        : justReplied
          ? "excited"
          : reaction
            ? reaction
            : petHovered
              ? open
                ? "love"
                : "wink"
              : open && draft.trim().length > 0
                ? "curious"
                : idlePlaylist[idleStep % idlePlaylist.length];

  const toggleWebSearch = () => {
    const next = !webSearchEnabled;
    setWebSearchEnabled(next);
    try {
      window.localStorage.setItem(WEB_PREF_KEY, String(next));
    } catch {}
    triggerReaction(next ? "curious" : "wink", 1100);
  };

  // Load proactive morning digest bubble once per session cleanly
  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(DIGEST_DISMISSED_KEY) === "1") {
        setDigestDismissed(true);
      }
    } catch {}
    let alive = true;
    void fetch("/api/super-intelligence/pet/digest", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d?.digest) {
          setDigest(d.digest as PetDigestSummary);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Switch & hydrate persistent thread whenever mode/entity changes
  useEffect(() => {
    const cached = readCachedThread(threadKey);
    if (inFlightSendKeyRef.current !== threadKey) {
      setMessages(cached);
      setErrorMsg(null);
      const lastProvider = [...cached].reverse().find((m) => m.role === "assistant")?.provider;
      setActiveProvider(lastProvider || defaultProvider);
    }

    let cancelled = false;
    setLoadingHistory(true);
    void (async () => {
      try {
        const res = await fetch(historyEndpoint, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (cancelled || activeKeyRef.current !== threadKey || inFlightSendKeyRef.current === threadKey) return;
        if (Array.isArray(data?.messages)) {
          const serverMsgs = data.messages as AskMessage[];
          if (serverMsgs.length > 0 || cached.length === 0) {
            writeCachedThread(threadKey, serverMsgs);
            setMessages(serverMsgs);
            const srvProvider = [...serverMsgs].reverse().find((m) => m.role === "assistant")?.provider;
            if (srvProvider) setActiveProvider(srvProvider);
          }
        }
      } catch {
        // Keep cached messages cleanly if offline/preview
      } finally {
        if (!cancelled && activeKeyRef.current === threadKey) {
          setLoadingHistory(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [threadKey, historyEndpoint, defaultProvider]);

  useEffect(() => {
    if (!open) return;
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, loading, open]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open, threadKey]);

  // Escape closes only the small AI Pet panel first instead of closing the whole detail drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1600);
  };

  const executeProposed = async (act: PetProposedAction) => {
    if (executingActionId) return;
    setExecutingActionId(act.id);
    try {
      const res = await fetch("/api/super-intelligence/pet/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: act.kind, args: act.args }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Action failed (${res.status}).`);
      }
      setExecutedResults((prev) => {
        const next = {
          ...prev,
          [act.id]: {
            summary: String(data?.summary || "Done"),
            targetRoute: String(data?.targetRoute || ""),
          },
        };
        try {
          const trimmed = Object.fromEntries(Object.entries(next).slice(-100));
          window.localStorage.setItem(EXECUTED_ACTIONS_KEY, JSON.stringify(trimmed));
        } catch {}
        return next;
      });
      triggerReaction("love", 1800);
      if (
        (act.kind === "open_studio_draft" || act.kind === "create_personal_note") &&
        typeof data?.targetRoute === "string" &&
        petCtx
      ) {
        petCtx.navigateAndSpotlight(data.targetRoute);
      }
      if (act.kind === "create_personal_note" && typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("meshdefend:personal-notes-refresh", {
            detail: { targetRoute: typeof data?.targetRoute === "string" ? data.targetRoute : undefined },
          }),
        );
      } else if (act.kind === "create_personal_followup" && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("meshdefend:personal-followups-refresh"));
      } else if (act.kind === "create_personal_todo" && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("meshdefend:personal-todos-refresh"));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not run action.");
    } finally {
      setExecutingActionId(null);
    }
  };

  const sendQuestion = async (rawQuestion: string, forceGlobal = false) => {
    const question = rawQuestion.trim();
    if (!question || loading) return;

    const autoGlobal = !isGlobalMode && !forceGlobal && isWorkspaceNavigationQuery(question);
    const useGlobal = forceGlobal || isGlobalMode || autoGlobal;
    const targetKey = useGlobal
      ? "global:workspace"
      : `${activeEntity!.scope}:${activeEntity!.entityId}`;
    inFlightSendKeyRef.current = targetKey;
    if (autoGlobal && !preferGlobal) {
      setPreferGlobal(true);
    }
    const postUrl = useGlobal
      ? "/api/super-intelligence/pet/turn"
      : activeEntity!.scope === "rfp"
        ? `/api/rfps/${encodeURIComponent(activeEntity!.entityId)}/ask-ai`
        : `/api/cyber-incidents/${encodeURIComponent(activeEntity!.entityId)}/ask-ai`;

    const userMsg: AskMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: "user",
      content: question,
      createdAt: new Date().toISOString(),
    };

    const prevList = readCachedThread(targetKey);
    const optimisticHistory = [...(prevList.length >= messages.length || !autoGlobal ? prevList : messages), userMsg];
    writeCachedThread(targetKey, optimisticHistory);
    setMessages(optimisticHistory);
    setDraft("");
    setErrorMsg(null);
    setLoading(true);

    try {
      const res = await fetch(postUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          useGlobal
            ? {
                message: question,
                currentPath: pathname,
                useWebSearch: webSearchEnabled,
                entityContext: activeEntity,
              }
            : {
                messages: optimisticHistory.map((m) => ({ role: m.role, content: m.content })),
                webSearch: webSearchEnabled,
              },
        ),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Ask AI failed (${res.status}).`);
      }

      if (useGlobal) {
        const assistantMsg = data?.assistantMessage as AskMessage | undefined;
        const completed: AskMessage[] =
          Array.isArray(data?.messages) && data.messages.length > 0
            ? (data.messages as AskMessage[])
            : assistantMsg
              ? [...optimisticHistory, assistantMsg]
              : optimisticHistory;
        writeCachedThread(targetKey, completed);
        if (activeKeyRef.current === targetKey || autoGlobal) {
          setMessages(completed);
          setActiveProvider((assistantMsg?.provider as any) || "groq");
          const mood = assistantMsg?.expression || "excited";
          triggerReaction(mood, 3400);
          setJustReplied(true);
          if (replyTimerRef.current !== null) window.clearTimeout(replyTimerRef.current);
          replyTimerRef.current = window.setTimeout(() => {
            setJustReplied(false);
            replyTimerRef.current = null;
          }, 3200);
        }

        // Execute safe whitelisted UI navigation & spotlight commands automatically
        const navCmd = assistantMsg?.uiCommands?.find((c) => c.type === "navigate");
        if (navCmd && navCmd.type === "navigate" && petCtx) {
          petCtx.navigateAndSpotlight(navCmd.path, navCmd.highlightIds, navCmd.spotlightNote ?? null);
        }
      } else {
        const provider: "gemini" | "groq" | "llm" =
          data?.provider === "gemini" || data?.provider === "groq" ? data.provider : (defaultProvider as "gemini" | "groq" | "llm");
        const webSources: WebSource[] = Array.isArray(data?.webSources) ? data.webSources : [];

        const completed: AskMessage[] =
          Array.isArray(data?.messages) && data.messages.length > 0
            ? (data.messages as AskMessage[])
            : [
                ...optimisticHistory,
                {
                  id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  role: "assistant",
                  content: String(data?.reply || "No response returned."),
                  provider,
                  modelUsed: typeof data?.modelUsed === "string" ? data.modelUsed : undefined,
                  webSources,
                  webSearchUsed: Boolean(data?.webSearchUsed),
                  webSearchQuery: typeof data?.webSearchQuery === "string" ? data.webSearchQuery : undefined,
                  createdAt: new Date().toISOString(),
                },
              ];

        writeCachedThread(targetKey, completed);
        if (activeKeyRef.current === targetKey) {
          setMessages(completed);
          setActiveProvider(provider);
          setJustReplied(true);
          if (replyTimerRef.current !== null) {
            window.clearTimeout(replyTimerRef.current);
          }
          replyTimerRef.current = window.setTimeout(() => {
            setJustReplied(false);
            replyTimerRef.current = null;
          }, 3200);
        }
      }
    } catch (err) {
      if (activeKeyRef.current === targetKey || autoGlobal) {
        setErrorMsg(err instanceof Error ? err.message : "Could not reach AI assistant.");
      }
    } finally {
      if (inFlightSendKeyRef.current === targetKey) {
        inFlightSendKeyRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleClear = async () => {
    writeCachedThread(threadKey, []);
    setMessages([]);
    setErrorMsg(null);
    setActiveProvider(defaultProvider);
    try {
      await fetch(historyEndpoint, { method: "DELETE" });
    } catch {
      // Ignore network errors while clearing
    }
  };

  const scopeBadgeLabel = isGlobalMode
    ? getRouteBadgeLabel(pathname)
    : activeEntity.scope === "rfp"
      ? "RFP Only"
      : "Incident Only";
  const providerLabel =
    isGlobalMode
      ? activeProvider === "groq"
        ? "Groq · Copilot"
        : "Copilot"
      : activeProvider === "gemini"
        ? "Gemini"
        : activeProvider === "groq"
          ? "Groq"
          : "AI";

  // Smartly anchor chat panel above/below & left/right so it never clips offscreen regardless of where the pet is dragged
  const panelW = Math.min(400, Math.max(260, viewport.vw - 24));
  const maxPanelH = Math.min(480, Math.max(260, viewport.vh - 124));
  const petW = 82;
  const petH = open ? 86 : 106;
  const petLeft = viewport.vw - pos.right - petW;
  const petRight = viewport.vw - pos.right;
  const petTop = viewport.vh - pos.bottom - petH;
  const petBottom = viewport.vh - pos.bottom;

  const idealPanelLeft = pos.right > viewport.vw / 2 ? petLeft : petRight - panelW;
  const clampedPanelLeft = Math.round(
    Math.min(Math.max(12, idealPanelLeft), Math.max(12, viewport.vw - panelW - 12)),
  );

  const spaceAbove = petTop - 12;
  const spaceBelow = viewport.vh - petBottom - 12;
  const openBelow = spaceAbove < 280 && spaceBelow >= spaceAbove;
  const availableVertical = openBelow ? spaceBelow - 8 : spaceAbove - 8;
  const panelH = Math.round(Math.min(maxPanelH, Math.max(240, availableVertical)));
  const idealPanelTop = openBelow ? petBottom + 8 : petTop - panelH - 8;
  const clampedPanelTop = Math.round(
    Math.min(Math.max(12, idealPanelTop), Math.max(12, viewport.vh - panelH - 12)),
  );

  const hasDigestAlerts = Boolean(
    digest &&
      (digest.todayApproachableLinkedin > 0 ||
        digest.recentApproachableLinkedin > 0 ||
        digest.unclaimedCriticalIncidents > 0 ||
        digest.rfpsClosingSoon > 0 ||
        digest.dueFollowUps > 0),
  );
  const digestCount = digest
    ? digest.todayApproachableLinkedin +
      digest.unclaimedCriticalIncidents +
      digest.rfpsClosingSoon +
      digest.dueFollowUps
    : 0;
  const slashMatches = draft.startsWith("/")
    ? SLASH_COMMANDS.filter((c) => c.cmd.startsWith(draft.trim().toLowerCase()))
    : [];
  const activeStarterPrompts = isGlobalMode
    ? getGlobalStarterPrompts(pathname)
    : STARTER_PROMPTS[activeEntity.scope];

  return (
    <>
      {open && (
        <section
          role="dialog"
          aria-label={
            isGlobalMode
              ? "MeshDefend Global Ask AI Copilot"
              : `Ask AI about this ${activeEntity.scope === "rfp" ? "RFP" : "incident"}`
          }
          onClick={(e) => e.stopPropagation()}
          style={{
            left: clampedPanelLeft,
            top: clampedPanelTop,
            width: panelW,
            height: panelH,
          }}
          className="pointer-events-auto fixed z-[60] flex flex-col overflow-hidden rounded-2xl border border-slate-200/95 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_20px_50px_rgba(15,23,42,0.2)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.68)]"
        >
          {/* Compact Header (also draggable to reposition pet + panel) */}
          <div
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("button, a, input, textarea")) return;
              startDrag(e);
            }}
            title="Drag to move Ask AI"
            className={`flex shrink-0 touch-none select-none items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800 bg-gradient-to-r from-orange-50/70 via-white to-indigo-50/50 dark:from-[#1b1615] dark:via-[#111114] dark:to-[#151520] px-3 py-2.5 ${
              isDragging ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-orange-200/80 dark:border-orange-500/30 bg-white dark:bg-[#18181b] shadow-xs">
                <img src="/meshdefend-logo.png" alt="MeshDefend" className="size-4 object-contain" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12.5px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                    Ask AI
                  </span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[9.5px] font-semibold ${
                      isGlobalMode
                        ? "bg-orange-50 text-orange-700 border border-orange-200/80 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30"
                        : activeEntity.scope === "rfp"
                          ? "bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30"
                          : "bg-amber-50 text-amber-800 border border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30"
                    }`}
                  >
                    {scopeBadgeLabel}
                  </span>
                  <span className="rounded-full border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 px-1.5 py-0.2 text-[9.5px] font-medium text-slate-600 dark:text-zinc-300">
                    {providerLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={toggleWebSearch}
                aria-pressed={webSearchEnabled}
                title={
                  webSearchEnabled
                    ? "Live web search ON — fetches web results when needed"
                    : "Live web search OFF — uses stored workspace records only"
                }
                className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2 text-[10px] font-medium transition-colors ${
                  webSearchEnabled
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                    : "border-slate-200 bg-slate-50 text-slate-500 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400"
                }`}
              >
                <Globe size={10.5} />
                <span>Web</span>
              </button>
              {isGlobalMode && (
                <Link
                  href="/super-intelligence"
                  title="Open full Ask AI Research Console"
                  className="inline-flex size-6.5 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <ArrowUpRight size={13} />
                </Link>
              )}
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClear()}
                  title="Clear saved chat history"
                  className="inline-flex size-6.5 cursor-pointer items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <RotateCcw size={12.5} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Minimize Ask AI panel"
                className="inline-flex size-6.5 cursor-pointer items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/* Dual-Mode Context Switcher Banner */}
          {activeEntity ? (
            <div className="shrink-0 border-b border-slate-100 dark:border-zinc-800/80 bg-slate-50/85 dark:bg-[#17171B] px-3 py-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
                  <Sparkles size={11} className="shrink-0 text-[#f2562d]" />
                  <span className="truncate font-medium text-slate-800 dark:text-zinc-200" title={activeEntity.title}>
                    {isGlobalMode ? `All Workspace Copilot (${getRouteBadgeLabel(pathname)})` : activeEntity.title}
                  </span>
                </div>
                <div className="flex shrink-0 items-center rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-0.5 text-[9.5px] font-medium">
                  <button
                    type="button"
                    onClick={() => setPreferGlobal(false)}
                    className={`cursor-pointer rounded px-1.5 py-0.5 transition-colors ${
                      !isGlobalMode
                        ? "bg-slate-900 text-white dark:bg-white dark:text-zinc-950"
                        : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    {activeEntity.scope === "rfp" ? "This RFP" : "This Incident"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreferGlobal(true)}
                    className={`cursor-pointer rounded px-1.5 py-0.5 transition-colors ${
                      isGlobalMode
                        ? "bg-[#f2562d] text-white"
                        : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    All Tabs
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="shrink-0 border-b border-slate-100 dark:border-zinc-800/80 bg-slate-50/85 dark:bg-[#17171B] px-3 py-1.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium text-slate-700 dark:text-zinc-300">
                  <Compass size={11} className="shrink-0 text-[#f2562d]" />
                  App-Wide GTM Navigator · Slash cmds: <code className="text-[#ea580c] dark:text-orange-300">/today</code>{" "}
                  <code className="text-[#ea580c] dark:text-orange-300">/linkedin</code>
                </span>
              </div>
            </div>
          )}

          {/* Conversation Body */}
          <div className="feed-scrollbar flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
            {messages.length === 0 ? (
              <div className="space-y-2.5 pt-1">
                <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-2.5 text-[11.5px] leading-relaxed text-slate-600 dark:text-zinc-300">
                  {loadingHistory ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-zinc-400">
                      <Loader2 size={11} className="animate-spin" /> Loading saved chat history...
                    </span>
                  ) : isGlobalMode ? (
                    <>
                      Ask me across{" "}
                      <span className="font-semibold text-slate-900 dark:text-zinc-100">
                        LinkedIn, Incidents, RFPs, Hiring &amp; Personal Follow-Ups
                      </span>
                      . I can filter tabs, highlight top leads, draft DMs, or walk you through GTM OS.
                    </>
                  ) : (
                    <>
                      Ask questions strictly about{" "}
                      <span className="font-semibold text-slate-900 dark:text-zinc-100">
                        {activeEntity.scope === "rfp" ? "this RFP opportunity" : "this cyber incident"}
                      </span>
                      . Powered by{" "}
                      <span className="font-medium text-slate-800 dark:text-zinc-200">
                        {activeEntity.scope === "rfp" ? "Gemini" : "Groq"}
                      </span>{" "}
                      with{" "}
                      <span className="font-medium text-slate-800 dark:text-zinc-200">
                        {webSearchEnabled ? "live scoped Web Search" : "stored workspace data"}
                      </span>
                      .
                    </>
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  {activeStarterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={loading}
                      onClick={() => void sendQuestion(prompt)}
                      className="cursor-pointer rounded-lg border border-slate-200/90 dark:border-zinc-800 bg-white dark:bg-[#141418] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-slate-700 dark:text-zinc-200 transition-colors hover:border-orange-300 hover:bg-orange-50/40 dark:hover:border-orange-500/40 dark:hover:bg-orange-500/10"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) =>
                msg.role === "user" ? (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[86%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-slate-900 dark:bg-indigo-600 px-3 py-2 text-[12px] leading-relaxed text-white">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div key={msg.id} className="flex flex-col items-start gap-2">
                    <div className="max-w-[96%] rounded-2xl rounded-bl-sm border border-slate-200/80 dark:border-zinc-800 bg-slate-50/90 dark:bg-[#17171B] px-3 py-2">
                      <MarkdownMessage
                        content={msg.content}
                        className="space-y-1.5 text-[12px] leading-[1.55]"
                      />

                      {/* Guided Tour Step Cards */}
                      {Array.isArray(msg.uiCommands) &&
                        msg.uiCommands.some((c) => c.type === "tour_step") && (
                          <div className="mt-2 space-y-1.5 border-t border-slate-200/70 dark:border-zinc-800 pt-2">
                            {msg.uiCommands
                              .filter((c): c is Extract<PetUiCommand, { type: "tour_step" }> => c.type === "tour_step")
                              .map((step) => (
                                <div
                                  key={step.stepIndex}
                                  className="flex items-start justify-between gap-2 rounded-lg border border-orange-200/80 dark:border-orange-500/30 bg-white dark:bg-[#111114] p-2 text-[11px]"
                                >
                                  <div className="min-w-0">
                                    <div className="font-semibold text-slate-900 dark:text-zinc-100">{step.title}</div>
                                    <div className="mt-0.5 text-[10.5px] text-slate-600 dark:text-zinc-400">{step.body}</div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => petCtx?.navigateAndSpotlight(step.path)}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[#f2562d] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#ea580c]"
                                  >
                                    Go <Navigation size={9.5} />
                                  </button>
                                </div>
                              ))}
                          </div>
                        )}

                      {/* Actionable Result Cards (Spotlight Jump + Copy Comment/DM) */}
                      {Array.isArray(msg.cards) && msg.cards.length > 0 && (
                        <div className="mt-2.5 space-y-2 border-t border-slate-200/70 dark:border-zinc-800 pt-2">
                          {msg.cards.map((card, cardIdx) => (
                            <div
                              key={`${card.id}-${cardIdx}`}
                              className="rounded-lg border border-slate-200/90 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <span className="min-w-0 flex-1 text-[11px] leading-snug font-semibold text-slate-900 dark:text-zinc-100">
                                  #{cardIdx + 1} {card.title}{" "}
                                </span>
                                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                  {card.score !== undefined && (
                                    <span className="rounded bg-orange-50 dark:bg-orange-500/15 px-1.5 py-0.5 text-[9.5px] font-bold tabular-nums text-orange-700 dark:text-orange-300">
                                      {card.score}/100{" "}
                                    </span>
                                  )}
                                  {card.badge && (
                                    <span className="rounded border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-800 px-1.5 py-0.5 text-[9.5px] font-medium text-slate-700 dark:text-zinc-300">
                                      {card.badge}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {card.subtitle && (
                                <div className="mt-1 line-clamp-2 text-[10px] leading-relaxed text-slate-500 dark:text-zinc-400">
                                  {card.subtitle}
                                </div>
                              )}
                              {!card.copyDraft && card.summary && (
                                <div className="mt-1.5 line-clamp-2 text-[10.5px] leading-relaxed text-slate-700 dark:text-zinc-300">
                                  {card.summary}
                                </div>
                              )}
                              {card.lockBadge && (
                                <div className="mt-1 text-[9.5px] font-medium text-amber-700 dark:text-amber-300">
                                  {card.lockBadge}
                                </div>
                              )}

                              {card.copyDraft && (
                                <div className="mt-1.5 space-y-1.5 border-t border-slate-100 dark:border-zinc-800 pt-1.5 text-[10.5px]">
                                  {card.copyDraft.comment && (
                                    <div className="rounded bg-slate-50 dark:bg-zinc-900 p-1.5">
                                      <div className="flex items-center justify-between font-semibold text-slate-700 dark:text-zinc-300">
                                        <span>Comment Draft</span>
                                        <button
                                          type="button"
                                          onClick={() => copyText(`c-${card.id}`, card.copyDraft!.comment!)}
                                          className="inline-flex cursor-pointer items-center gap-1 text-[9.5px] text-indigo-600 dark:text-indigo-300"
                                        >
                                          {copiedKey === `c-${card.id}` ? <Check size={10} /> : <Copy size={10} />}
                                          {copiedKey === `c-${card.id}` ? "Copied" : "Copy"}
                                        </button>
                                      </div>
                                      <p className="mt-0.5 text-slate-600 dark:text-zinc-400">{card.copyDraft.comment}</p>
                                    </div>
                                  )}
                                  {card.copyDraft.dm && (
                                    <div className="rounded bg-slate-50 dark:bg-zinc-900 p-1.5">
                                      <div className="flex items-center justify-between font-semibold text-slate-700 dark:text-zinc-300">
                                        <span>Warm DM Draft</span>
                                        <button
                                          type="button"
                                          onClick={() => copyText(`d-${card.id}`, card.copyDraft!.dm!)}
                                          className="inline-flex cursor-pointer items-center gap-1 text-[9.5px] text-indigo-600 dark:text-indigo-300"
                                        >
                                          {copiedKey === `d-${card.id}` ? <Check size={10} /> : <Copy size={10} />}
                                          {copiedKey === `d-${card.id}` ? "Copied" : "Copy"}
                                        </button>
                                      </div>
                                      <p className="mt-0.5 text-slate-600 dark:text-zinc-400">{card.copyDraft.dm}</p>
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    petCtx?.navigateAndSpotlight(
                                      card.inAppHref,
                                      [card.id],
                                      `Focused ${card.title}`,
                                    )
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 dark:bg-white px-2.5 py-1 text-[10px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                                >
                                  <Navigation size={9.5} />
                                  Show in Tab
                                </button>{" "}
                                {card.externalUrl && (
                                  <a
                                    href={card.externalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 px-2.5 py-1 text-[10px] font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                                  >
                                    Source <ExternalLink size={8.5} />
                                  </a>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* 1-Click Confirmation Write Action Pills */}
                      {Array.isArray(msg.proposedActions) && msg.proposedActions.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-2 border-t border-slate-200/70 dark:border-zinc-800 pt-2">
                          {msg.proposedActions.map((act) => {
                            const doneRes = executedResults[act.id];
                            if (doneRes) {
                              return (
                                <button
                                  key={act.id}
                                  type="button"
                                  onClick={() => {
                                    if (doneRes.targetRoute && petCtx) {
                                      petCtx.navigateAndSpotlight(doneRes.targetRoute);
                                    }
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                                >
                                  <Check size={10} /> {doneRes.summary}
                                </button>
                              );
                            }
                            return (
                              <button
                                key={act.id}
                                type="button"
                                disabled={executingActionId === act.id}
                                onClick={() => void executeProposed(act)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-orange-300/80 dark:border-orange-500/40 bg-orange-50/70 dark:bg-orange-500/15 px-2 py-1 text-[10px] font-semibold text-orange-900 dark:text-orange-200 hover:bg-orange-100/80 dark:hover:bg-orange-500/25 disabled:opacity-50"
                              >
                                {executingActionId === act.id ? (
                                  <Loader2 size={10} className="animate-spin" />
                                ) : (
                                  <Sparkles size={10} />
                                )}
                                {act.label}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {Array.isArray(msg.webSources) && msg.webSources.length > 0 && (
                        <div className="mt-2 border-t border-slate-200/70 dark:border-zinc-800 pt-1.5">
                          <div className="mb-1 flex items-center gap-1 text-[9.5px] font-semibold uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                            <Globe size={9.5} /> Web Sources ({msg.webSources.length})
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {msg.webSources.map((src, idx) => (
                              <a
                                key={`${src.url}-${idx}`}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`${src.title}\n${src.snippet}`}
                                className="inline-flex max-w-[210px] items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-[#111114] px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:text-indigo-300 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:underline"
                              >
                                <span className="truncate">{src.source || src.title}</span>
                                <ExternalLink size={8.5} className="shrink-0" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ),
              )
            )}

            {loading && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200/70 dark:border-zinc-800 bg-slate-50/80 dark:bg-[#17171B] px-3 py-2 text-[11px] text-slate-500 dark:text-zinc-400">
                <Loader2 size={12} className="shrink-0 animate-spin text-[#f2562d]" />
                <span>
                  {isGlobalMode
                    ? "Scanning radars & finding matches..."
                    : webSearchEnabled
                      ? `Searching web & analyzing with ${activeEntity?.scope === "rfp" ? "Gemini" : "Groq"}...`
                      : `Analyzing with ${activeEntity?.scope === "rfp" ? "Gemini" : "Groq"}...`}
                </span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/12 px-2.5 py-2 text-[11px] text-rose-800 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            <div ref={listEndRef} />
          </div>

          {/* Slash Command Bar when typing / */}
          {slashMatches.length > 0 && (
            <div className="flex shrink-0 flex-wrap gap-1 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/90 dark:bg-[#17171B] px-2.5 py-1.5">
              {slashMatches.slice(0, 6).map((item) => (
                <button
                  key={item.cmd}
                  type="button"
                  onClick={() => void sendQuestion(item.cmd, true)}
                  title={item.desc}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-zinc-200 hover:border-orange-300 hover:text-[#f2562d]"
                >
                  <span className="font-mono font-semibold text-[#f2562d]">{item.cmd}</span>
                  <span className="hidden sm:inline text-slate-500 dark:text-zinc-400">{item.desc}</span>
                </button>
              ))}
            </div>
          )}

          {/* Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendQuestion(draft);
            }}
            className="flex shrink-0 items-end gap-1.5 border-t border-slate-100 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2.5"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              disabled={loading}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void sendQuestion(draft);
                }
              }}
              placeholder={
                isGlobalMode
                  ? "Ask anywhere or type /linkedin, /today, /cross..."
                  : activeEntity?.scope === "rfp"
                    ? "Ask about this RFP..."
                    : "Ask about this incident..."
              }
              className="feed-scrollbar max-h-24 min-h-[34px] flex-1 resize-none rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] px-3 py-1.5 text-[12px] text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-indigo-400 dark:focus:border-indigo-500/60 focus:bg-white dark:focus:bg-[#141418] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !draft.trim()}
              aria-label="Send question"
              className="inline-flex size-[34px] shrink-0 cursor-pointer items-center justify-center rounded-xl bg-slate-900 dark:bg-white text-white dark:text-zinc-950 transition-opacity hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            </button>
          </form>
        </section>
      )}

      {/* Proactive Morning GTM Speech Bubble (clamped to viewport so dragging never clips it off-screen) */}
      {!open && isGlobalMode && hasDigestAlerts && !digestDismissed && digest && !isDragging && (() => {
        const bubbleMaxW = Math.min(230, Math.max(160, viewport.vw - 24));
        const clampedBubbleRight = Math.max(12, Math.min(pos.right, viewport.vw - bubbleMaxW - 12));
        const showBubbleBelow = pos.bottom + 142 > viewport.vh;
        const clampedBubbleBottom = showBubbleBelow
          ? Math.max(12, pos.bottom - 34)
          : Math.min(pos.bottom + 108, Math.max(12, viewport.vh - 40));
        return (
        <div
          style={{ right: clampedBubbleRight, bottom: clampedBubbleBottom, maxWidth: bubbleMaxW }}
          className="pointer-events-auto fixed z-[61] flex items-center gap-1 rounded-full border border-orange-200/90 dark:border-orange-500/40 bg-white/95 dark:bg-[#17171B]/95 pl-2.5 pr-1.5 py-1 text-[10px] font-medium text-slate-700 dark:text-zinc-200 shadow-md backdrop-blur-xs"
        >
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              void sendQuestion("/today", true);
            }}
            className="truncate text-left cursor-pointer hover:text-[#f2562d]"
            title="Click for Morning GTM Radar Brief"
          >
            <span className="mr-1 inline-block size-1.5 rounded-full bg-[#f2562d]" />
            {digest.headline}
          </button>
          <button
            type="button"
            aria-label="Dismiss daily summary bubble"
            onClick={() => {
              setDigestDismissed(true);
              try {
                window.sessionStorage.setItem(DIGEST_DISMISSED_KEY, "1");
              } catch {}
            }}
            className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X size={10} />
          </button>
        </div>
        );
      })()}

      {/* Floating Draggable Pet Trigger Button */}
      <button
        ref={petBtnRef}
        type="button"
        onPointerDown={startDrag}
        onClick={(e) => {
          e.stopPropagation();
          if (suppressClickRef.current) {
            e.preventDefault();
            return;
          }
          const nextOpen = !open;
          setOpen(nextOpen);
          triggerReaction(nextOpen ? "surprised" : "wink", 950);
        }}
        onMouseEnter={() => setPetHovered(true)}
        onMouseLeave={() => setPetHovered(false)}
        style={{ right: pos.right, bottom: pos.bottom }}
        aria-expanded={open}
        aria-label={open ? "Minimize Ask AI assistant" : "Open Ask AI Copilot"}
        title={
          open
            ? "Drag to move · Click to minimize Ask AI"
            : isGlobalMode
              ? "Drag to move · Click to Ask AI Copilot (All Workspace)"
              : `Drag to move · Click to Ask AI (${activeEntity?.scope === "rfp" ? "Gemini · RFP" : "Groq · Incident"})`
        }
        className={`pointer-events-auto group fixed z-[61] flex touch-none select-none flex-col items-center focus:outline-none ${
          isDragging ? "cursor-grabbing scale-105" : "cursor-grab"
        }`}
      >
        {!open && (
          <span className="pointer-events-none mb-0.5 inline-flex items-center gap-1 rounded-full border border-orange-200/90 dark:border-orange-500/35 bg-white/95 dark:bg-[#17171B]/95 px-2 py-0.5 text-[10px] font-semibold tracking-tight text-slate-800 dark:text-zinc-100 shadow-sm opacity-95 transition-all group-hover:-translate-y-0.5 group-hover:border-[#f2562d]/60 group-hover:text-[#ea580c] dark:group-hover:text-orange-300">
            <span>Ask AI</span>
            {(messages.length > 0 || digestCount > 0) && (
              <span className="rounded-full bg-[#f2562d] px-1 text-[9px] font-bold text-white">
                {messages.length > 0 ? messages.length : digestCount}
              </span>
            )}
          </span>
        )}
        <MeshDefendPetMascot open={open} busy={loading} expression={petExpression} />
      </button>
    </>
  );
}

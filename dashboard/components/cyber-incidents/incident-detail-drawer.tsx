"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileSearch,
  GitMerge,
  Globe,
  History,
  Info,
  LoaderCircle,
  Lock,
  ShieldAlert,
  Sparkles,
  Split,
  Unlock,
  Users,
  Wand2,
  X,
  XCircle,
} from "lucide-react";
import { OutreachLockBadge } from "@/components/outreach-lock-badge";
import { useRegisterPetEntity } from "@/components/workspace-pet-context";
import { TeamCollabPanel } from "@/components/team-collab-panel";
import { Button } from "@/components/ui/button";
import {
  ACTION_META,
  formatRelativeTime,
  formatTimestampLocal,
  RECOVERY_META,
  RELEVANCE_META,
  VERIFICATION_META,
  type CyberIncident,
  type GateCheckResult,
} from "./types";

type DrawerTab = "overview" | "timeline" | "outreach" | "evidence" | "collab";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}

function resolveExtraInfoItems(input: {
  inc: CyberIncident;
  articles: any[];
  evidence: any[];
}): string[] {
  const { inc, articles, evidence } = input;
  const primaryDesc = inc.verified_attack_facts || inc.factual_summary_short || inc.summary || "";
  const coveredSources = [
    primaryDesc,
    inc.updates_detail || "",
    inc.business_impact_short || inc.disruption_downtime || "",
    inc.recovery_status || "",
  ];

  const tokenize = (text: string) =>
    text
      .toLowerCase()
      .replace(/^(?:verified|confirmed|reported|claimed)\s*:\s*/i, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

  const coveredJoined = coveredSources.join(" ").toLowerCase();
  const coveredTokenSets = coveredSources.map((s) => new Set(tokenize(s))).filter((s) => s.size >= 4);

  const isDuplicateText = (candidate: string): boolean => {
    const norm = candidate.toLowerCase().replace(/\s+/g, " ").trim();
    if (!norm || norm.length < 8) return true;
    if (/^(?:none|n\/a|no additional|not applicable|nothing else)\b/i.test(norm)) return true;
    if (coveredJoined.includes(norm)) return true;
    const tokens = tokenize(norm);
    if (tokens.length < 4) return false;
    return coveredTokenSets.some((set) => {
      const overlap = tokens.filter((w) => set.has(w)).length;
      return overlap / tokens.length >= 0.78;
    });
  };

  const storedExtra = (inc.extra_info || "").trim();
  if (storedExtra) {
    const units = storedExtra
      .split(/\n+/)
      .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter((line) => !isDuplicateText(line));
    if (units.length > 0) return units.slice(0, 8);
  }

  // Deterministic non-duplicate fallback when extra_info has not been extracted yet
  const fallback: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (raw: string | null | undefined) => {
    const clean = String(raw || "").replace(/\s+/g, " ").trim();
    if (!clean || isDuplicateText(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    fallback.push(clean);
  };

  if (inc.notes) pushUnique(`Analyst notes: ${inc.notes}`);
  if (inc.summary && (inc.verified_attack_facts || inc.factual_summary_short)) {
    pushUnique(inc.summary);
  }
  if (inc.title && inc.title.length >= 24) {
    pushUnique(inc.title);
  }
  for (const ev of evidence.slice(0, 4)) {
    pushUnique(ev?.excerpt || ev?.claim_text);
  }
  for (const art of articles.slice(0, 4)) {
    pushUnique(art?.summary_snippet || art?.snippet || art?.title);
  }
  return fallback.slice(0, 4);
}

function formatIncidentMarkdown(input: {
  inc: CyberIncident;
  gates: GateCheckResult[];
  timeline: any[];
  articles: any[];
  evidence: any[];
  currentCapMatches: any[];
  roadmapMatches: any[];
}): string {
  const { inc, gates, timeline, articles, evidence, currentCapMatches, roadmapMatches } = input;
  const lines: string[] = [];
  const incidentType = (inc.incident_type_v2 || inc.attack_type || "unknown").replace(/_/g, " ");
  const sector = inc.company?.industry || inc.sector || "Unknown";
  const domain = inc.company?.verified_domain || (inc.entity_resolution_status === "resolved" ? "Domain unverified" : "Unresolved entity");

  lines.push(`# Cyber Incident Dossier: ${inc.victim}`);
  lines.push("");
  lines.push(`- **Incident ID**: \`${inc.id}\``);
  lines.push(`- **Verification & Confidence**: ${inc.verification_status || "UNKNOWN"} (Confidence: ${inc.evidence_confidence || "LOW"})`);
  lines.push(`- **Current Relevance / Priority**: ${inc.current_relevance || "UNKNOWN"} · ${inc.commercial_priority || "UNRATED"}`);
  lines.push(`- **Recommended Next Step**: ${inc.recommended_next_action || inc.next_action || "INVESTIGATE"}`);
  lines.push(`- **Incident Type**: ${incidentType}`);
  lines.push(`- **Country / Sector / Domain**: ${inc.country || "Unknown"} · ${sector}${inc.company?.employee_band ? ` (${inc.company.employee_band} emp)` : ""} · ${domain}`);
  lines.push(
    `- **Dates**: Event: ${inc.event_date_start || inc.incident_date || "Unknown"} · First Disclosed: ${inc.first_public_disclosure || inc.reported_date || "Unknown"} · Last Updated: ${inc.last_material_update_at || inc.reported_date || "Unknown"}`,
  );
  lines.push(`- **Sources / Articles**: ${inc.independent_source_count ?? 1} independent source(s) / ${articles.length || inc.article_count || inc.source_count || 1} article(s)`);
  if (inc.official_source_url) lines.push(`- **Primary Source**: ${inc.official_source_url}`);
  lines.push("");

  if (inc.why_meshdefend) {
    lines.push("## Why MeshDefend?");
    lines.push(inc.why_meshdefend);
    lines.push("");
  }

  lines.push("## Factual Incident Summary");
  lines.push(inc.verified_attack_facts || inc.factual_summary_short || inc.summary || "Summary not available.");
  if (inc.updates_detail) {
    lines.push("");
    lines.push(`> **Updates**: ${inc.updates_detail}`);
  }
  lines.push("");

  const extraInfoItems = resolveExtraInfoItems({ inc, articles, evidence });
  lines.push("## Extra Info");
  if (extraInfoItems.length > 0) {
    for (const item of extraInfoItems) lines.push(`- ${item}`);
  } else {
    lines.push("No additional unmentioned incident details disclosed beyond the primary summary.");
  }
  lines.push("");

  lines.push("## Business Impact & Recovery Status");
  lines.push(
    `- **Business Impact (${inc.business_impact_status || "UNKNOWN"})**: ${
      inc.business_impact_status === "CONFIRMED"
        ? inc.business_impact_short || inc.disruption_downtime
        : inc.disruption_downtime || "Not confirmed in public disclosures."
    }`,
  );
  lines.push(
    `- **Recovery Status (${inc.recovery_status_enum || "UNKNOWN"})**: ${inc.recovery_status || "Not confirmed in public disclosures."}`,
  );
  if (inc.recovery_as_of) lines.push(`- **Recovery As Of**: ${inc.recovery_as_of}`);
  lines.push("");

  lines.push("## Unknowns & Unconfirmed Facts (Do Not Infer)");
  if (Array.isArray(inc.unknowns_json) && inc.unknowns_json.length > 0) {
    for (const u of inc.unknowns_json) lines.push(`- ${u}`);
  } else {
    lines.push(`- ${inc.not_confirmed || "Impact, backup posture, and full restoration timeline unverified."}`);
  }
  lines.push("");

  lines.push("## MeshDefend Capability Fit");
  if (inc.resoc_operational_fit && inc.current_relevance !== "NONE") {
    lines.push(`**Operational Fit Hypothesis**: ${inc.resoc_operational_fit}`);
    lines.push("");
  }
  if (inc.buyer_role_suggested && inc.current_relevance !== "NONE") {
    lines.push(`- **Suggested Buyer Functions**: ${inc.buyer_role_suggested}`);
  }
  if (currentCapMatches.length === 0) {
    lines.push("- No current MeshDefend product fit established from available evidence.");
  } else {
    for (const m of currentCapMatches) {
      lines.push(`- **${m.label}** (\`${m.availability}\`, \`${m.support_status}\`)`);
      if (m.observed_consequence) lines.push(`  - Observed signal: ${m.observed_consequence}`);
      if (m.assessment_use_case) lines.push(`  - Discovery fit: ${m.assessment_use_case}`);
    }
  }
  if (roadmapMatches.length > 0) {
    lines.push("- **Strategic / Roadmap Only**:");
    for (const r of roadmapMatches) lines.push(`  - ${r.label}: ${r.assessment_use_case || r.observed_consequence}`);
  }
  lines.push("");

  if (timeline.length > 0) {
    lines.push(`## Chronological Timeline (${timeline.length})`);
    for (const u of timeline) {
      const dt = String(u.reported_at || u.event_at || "").slice(0, 19).replace("T", " ");
      const srcs = Array.isArray(u.source_urls) && u.source_urls.length > 0 ? ` (${u.source_urls.join(" | ")})` : "";
      lines.push(`- **${dt || "Undated"}** [\`${u.update_type}\`]: ${u.change_summary}${srcs}`);
    }
    lines.push("");
  }

  if (evidence.length > 0) {
    lines.push(`## Traceable Evidence Claims (${evidence.length})`);
    for (const ev of evidence) {
      const link = ev.article_url ? ` ([link](${ev.article_url}))` : "";
      lines.push(`- **${ev.publisher}** (\`${ev.source_type}\` · \`${ev.assertion_status}\`): ${ev.excerpt || ev.claim_text || ""}${link}`);
    }
    lines.push("");
  }

  const allSources =
    articles.length > 0
      ? articles.map((a) => ({ title: a.title || a.publisher, publisher: a.publisher, url: a.canonical_url, dt: a.published_at }))
      : (inc.sources ?? []).map((s) => ({ title: s.title || s.source_name, publisher: s.source_name, url: s.canonical_url, dt: s.published_at_utc }));
  if (allSources.length > 0) {
    lines.push(`## Linked Articles & Sources (${allSources.length})`);
    for (const s of allSources) {
      const dt = s.dt ? ` (${String(s.dt).slice(0, 10)})` : "";
      lines.push(`- **${s.publisher}**${dt}: [${s.title || s.url}](${s.url})`);
    }
    lines.push("");
  }

  if (gates.length > 0) {
    const passed = gates.filter((g) => g.passed).length;
    lines.push(`## Outreach Readiness Gates (${passed}/${gates.length} Passed)`);
    for (const g of gates) {
      lines.push(`- [${g.passed ? "x" : " "}] **${g.label}**: ${g.reason}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

export function IncidentDetailDrawer({
  incident,
  onClose,
  onSelectIncident,
  onRefreshQueue,
  onToggleSave,
  onRunDeepBrief,
  autoRefreshBrief,
  autoRefreshReady = true,
  onToggleAutoRefreshBrief,
  bookmarkingId,
  enrichingId,
}: {
  incident: CyberIncident;
  onClose: () => void;
  onSelectIncident: (id: string) => void;
  onRefreshQueue: () => void;
  onToggleSave: (inc: CyberIncident, visibility: "team" | "private", followUpDays: string) => Promise<void>;
  onRunDeepBrief: (inc: CyberIncident) => Promise<void>;
  autoRefreshBrief: boolean;
  autoRefreshReady?: boolean;
  onToggleAutoRefreshBrief: () => void;
  bookmarkingId: string | null;
  enrichingId: string | null;
}) {
  const [activeTab, setActiveTab] = useState<DrawerTab>("overview");
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierError, setDossierError] = useState("");
  const [dossier, setDossier] = useState<any>(null);

  useRegisterPetEntity({
    scope: "incident",
    entityId: incident.id,
    title: dossier?.victim || incident.victim,
    subtitle: dossier?.title || incident.title,
  });

  const [saveVisibility, setSaveVisibility] = useState<"team" | "private">(
    incident.team_saved === false ? "private" : "team",
  );
  const [saveFollowUpDays, setSaveFollowUpDays] = useState<string>("");
  const [showUnknowns, setShowUnknowns] = useState(false);
  const [showAllCoverage, setShowAllCoverage] = useState(false);
  const [showAllArticles, setShowAllArticles] = useState(false);
  const [showAllGates, setShowAllGates] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  // Outreach / Company / Override forms
  const [actionMsg, setActionMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [verifiedContactInput, setVerifiedContactInput] = useState("");
  const [outreachRouteInput, setOutreachRouteInput] = useState("unverified");

  const [companyDomainInput, setCompanyDomainInput] = useState("");
  const [companyIndustryInput, setCompanyIndustryInput] = useState("");
  const [companyEmployeeBandInput, setCompanyEmployeeBandInput] = useState("");
  const [companyCrmStatusInput, setCompanyCrmStatusInput] = useState("unknown");
  const [companySuppressionInput, setCompanySuppressionInput] = useState("none");
  const [companySuppressionReason, setCompanySuppressionReason] = useState("");
  const [warmIntroInput, setWarmIntroInput] = useState("");
  const [partnerRouteInput, setPartnerRouteInput] = useState("");

  const [overrideRationale, setOverrideRationale] = useState("");
  const [overrideRelevance, setOverrideRelevance] = useState("");
  const [mergeTargetId, setMergeTargetId] = useState("");

  const isMountedRef = useRef(true);
  const currentIncidentIdRef = useRef(incident.id);
  const prevIncidentIdRef = useRef(incident.id);
  const loadedDossierIdRef = useRef<string | null>(null);
  const initialDossierPromiseRef = useRef<Promise<CyberIncident | null> | null>(null);
  const lastAutoBriefIdRef = useRef<string | null>(null);
  const latestIncidentPropRef = useRef(incident);
  latestIncidentPropRef.current = incident;
  const onRunDeepBriefRef = useRef(onRunDeepBrief);
  onRunDeepBriefRef.current = onRunDeepBrief;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadDossier = useCallback(async (opts?: { silent?: boolean }): Promise<CyberIncident | null> => {
    const targetId = incident.id;
    if (!opts?.silent) setDossierLoading(true);
    setDossierError("");
    try {
      const data = await apiFetch<any>(`/api/cyber-incidents/${encodeURIComponent(targetId)}/dossier`);
      if (!isMountedRef.current || currentIncidentIdRef.current !== targetId) return null;
      setDossier(data);
      const inc = data.incident;
      const wf = inc?.outreach_workflow;
      const canPrefillSafeAngle =
        inc?.recommended_next_action === "OUTREACH_READY" ||
        (inc?.current_relevance === "HIGH" &&
          (inc?.recovery_status_enum === "RESTORED" || inc?.recovery_status_enum === "NO_DISRUPTION_CONFIRMED"));
      const safeAngle = canPrefillSafeAngle ? inc?.approved_outreach_angle || "" : "";
      const initialBody = wf?.draft_body || safeAngle || "";
      setDraftSubject(
        wf?.draft_subject || (initialBody ? `${inc.victim}: critical service visibility & recovery readiness` : ""),
      );
      setDraftBody(initialBody);
      setOutreachRouteInput(wf?.outreach_route || inc.outreach_route || "unverified");
      setVerifiedContactInput(
        Array.isArray(wf?.verified_contacts) && wf.verified_contacts[0]
          ? typeof wf.verified_contacts[0] === "string"
            ? wf.verified_contacts[0]
            : `${wf.verified_contacts[0].name || ""} <${wf.verified_contacts[0].email || ""}>`.trim()
          : "",
      );
      if (inc.company) {
        setCompanyDomainInput(inc.company.verified_domain || "");
        setCompanyIndustryInput(inc.company.industry || "");
        setCompanyEmployeeBandInput(inc.company.employee_band || "");
        setCompanyCrmStatusInput(inc.company.crm_status || "unknown");
        setCompanySuppressionInput(inc.company.suppression_status || "none");
        setCompanySuppressionReason(inc.company.suppression_reason || "");
        setWarmIntroInput(inc.company.warm_intro_route || "");
        setPartnerRouteInput(inc.company.partner_route || "");
      }
      if (!opts?.silent) {
        setShowUnknowns(true);
      }

      // Mark unread updates read automatically once user views detail
      if ((inc.unread_updates_count ?? 0) > 0) {
        void apiFetch(`/api/cyber-incidents/${encodeURIComponent(targetId)}/read`, { method: "POST" }).catch(() => {});
      }
      return inc ?? null;
    } catch (err) {
      if (!opts?.silent && isMountedRef.current && currentIncidentIdRef.current === targetId) {
        setDossierError(err instanceof Error ? err.message : "Could not load incident details.");
      }
      return null;
    } finally {
      if (!opts?.silent && isMountedRef.current && currentIncidentIdRef.current === targetId) {
        setDossierLoading(false);
      }
    }
  }, [incident.id]);

  const loadDossierRef = useRef(loadDossier);
  loadDossierRef.current = loadDossier;

  useEffect(() => {
    const targetId = incident.id;
    currentIncidentIdRef.current = targetId;
    if (prevIncidentIdRef.current !== targetId) {
      prevIncidentIdRef.current = targetId;
      setDossier(null);
      setActiveTab("overview");
      setActionMsg(null);
    }

    // Load initial /dossier once per opened incident (regardless of auto-refresh setting)
    if (loadedDossierIdRef.current !== targetId) {
      loadedDossierIdRef.current = targetId;
      initialDossierPromiseRef.current = loadDossierRef.current();
    }

    // Auto-run Refresh Brief once per opened incident only when toggle is ON
    if (!autoRefreshReady || !autoRefreshBrief || lastAutoBriefIdRef.current === targetId) {
      return;
    }
    lastAutoBriefIdRef.current = targetId;

    void (async () => {
      const loadedInc = await (initialDossierPromiseRef.current ?? Promise.resolve(null));
      if (!isMountedRef.current || currentIncidentIdRef.current !== targetId) return;

      try {
        await onRunDeepBriefRef.current(loadedInc ?? latestIncidentPropRef.current);
        if (!isMountedRef.current || currentIncidentIdRef.current !== targetId) return;
        await loadDossierRef.current({ silent: true });
        if (!isMountedRef.current || currentIncidentIdRef.current !== targetId) return;
        setActionMsg({ kind: "ok", text: "Analyzed sources & refreshed structured brief." });
      } catch (err) {
        if (!isMountedRef.current || currentIncidentIdRef.current !== targetId) return;
        setActionMsg({ kind: "err", text: err instanceof Error ? err.message : "Auto brief refresh failed." });
      }
    })();
  }, [incident.id, autoRefreshBrief, autoRefreshReady]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const inc: CyberIncident = dossier?.incident ?? incident;
  const gates: GateCheckResult[] = dossier?.gates ?? [];
  const timeline: any[] = dossier?.timeline ?? [];
  const articles: any[] = dossier?.articles ?? [];
  const evidence: any[] = dossier?.evidence ?? [];
  const otherIncidents: any[] = dossier?.otherCompanyIncidents ?? [];

  const actionKey = (inc.recommended_next_action || "INVESTIGATE") as keyof typeof ACTION_META;
  const actionMeta = ACTION_META[actionKey] ?? ACTION_META.INVESTIGATE;
  const relKey = (inc.current_relevance || "UNKNOWN") as keyof typeof RELEVANCE_META;
  const relMeta = RELEVANCE_META[relKey] ?? RELEVANCE_META.UNKNOWN;
  const recKey = (inc.recovery_status_enum || "UNKNOWN") as keyof typeof RECOVERY_META;
  const recMeta = RECOVERY_META[recKey] ?? RECOVERY_META.UNKNOWN;
  const verKey = (inc.verification_status || "UNKNOWN") as keyof typeof VERIFICATION_META;
  const verMeta = VERIFICATION_META[verKey] ?? VERIFICATION_META.UNKNOWN;

  const currentCapMatches = (inc.capability_matches ?? []).filter((m) => m.availability !== "roadmap");
  const roadmapMatches = inc.roadmap_matches ?? [];
  const wf = inc.outreach_workflow;
  const isOutreachReady = inc.recommended_next_action === "OUTREACH_READY";
  const isApproved = wf?.approval_status === "approved";
  const draftWordCount = draftBody.trim() ? draftBody.trim().split(/\s+/).filter(Boolean).length : 0;

  const postAction = async (url: string, body: any, successText: string) => {
    setBusyAction(true);
    setActionMsg(null);
    try {
      await apiFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setActionMsg({ kind: "ok", text: successText });
      await loadDossier({ silent: true });
      onRefreshQueue();
    } catch (err) {
      setActionMsg({ kind: "err", text: err instanceof Error ? err.message : "Action failed." });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveCompanyProfile = async () => {
    if (!inc.company_id) return;
    setBusyAction(true);
    setActionMsg(null);
    try {
      await apiFetch(`/api/cyber-incidents/companies/${encodeURIComponent(inc.company_id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          verified_domain: companyDomainInput,
          industry: companyIndustryInput,
          employee_band: companyEmployeeBandInput,
          crm_status: companyCrmStatusInput,
          suppression_status: companySuppressionInput,
          suppression_reason: companySuppressionReason,
          warm_intro_route: warmIntroInput,
          partner_route: partnerRouteInput,
        }),
      });
      setActionMsg({ kind: "ok", text: "Company details updated & qualification gates recomputed." });
      await loadDossier({ silent: true });
      onRefreshQueue();
    } catch (err) {
      setActionMsg({ kind: "err", text: err instanceof Error ? err.message : "Update failed." });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveRouteAndCrm = async () => {
    setBusyAction(true);
    setActionMsg(null);
    try {
      if (inc.company_id) {
        await apiFetch(`/api/cyber-incidents/companies/${encodeURIComponent(inc.company_id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ crm_status: companyCrmStatusInput }),
        });
      }
      await apiFetch(`/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_route_contacts",
          outreach_route: outreachRouteInput,
          verified_contacts: verifiedContactInput.trim() ? [verifiedContactInput.trim()] : [],
        }),
      });
      setActionMsg({ kind: "ok", text: "Saved outreach route, contact & CRM status; gates recomputed." });
      await loadDossier({ silent: true });
      onRefreshQueue();
    } catch (err) {
      setActionMsg({ kind: "err", text: err instanceof Error ? err.message : "Failed to save route & CRM." });
    } finally {
      setBusyAction(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const md = formatIncidentMarkdown({
      inc,
      gates,
      timeline,
      articles,
      evidence,
      currentCapMatches,
      roadmapMatches,
    });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
      } else {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedMd(true);
      setActionMsg({ kind: "ok", text: "Copied full incident dossier as Markdown (.md)." });
      setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      setActionMsg({ kind: "err", text: "Clipboard copy failed — browser denied permission." });
    }
  };

  const failedGates = gates.filter((g) => !g.passed);
  const passedGates = gates.filter((g) => g.passed);
  const canPrepareDraft =
    inc.entity_resolution_status === "resolved" &&
    inc.verification_status === "CONFIRMED" &&
    inc.current_relevance === "HIGH";

  const primaryEvidenceUrl =
    inc.official_source_url ||
    evidence.find((e) => e.article_url)?.article_url ||
    articles[0]?.canonical_url ||
    inc.sources?.[0]?.canonical_url ||
    null;

  const visibleTimeline = showAllCoverage
    ? timeline
    : timeline.filter(
        (u) =>
          u.material ||
          u.update_type === "NEW_INCIDENT" ||
          u.update_type === "CORRECTION" ||
          u.update_type === "CONFLICT",
      );

  // Dedupe grouped articles cleanly by canonical_url / syndication group
  const displayedArticles = showAllArticles ? articles : articles.slice(0, 6);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Incident detail for ${inc.victim}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-[820px] flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
        {/* TOP ABOVE-THE-FOLD HIERARCHY (Desktop visible immediately without hunting) */}
        <div className="shrink-0 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className={`rounded border px-1.5 py-0.5 font-semibold ${verMeta.style}`}>
                  {verMeta.label}
                </span>
                <span className={`rounded border px-1.5 py-0.5 font-semibold ${relMeta.style}`}>
                  {relMeta.label}
                </span>
                <span className={`rounded border px-1.5 py-0.5 font-medium ${recMeta.style}`}>
                  {recMeta.label}
                </span>
                {inc.commercial_priority && inc.commercial_priority !== "UNRATED" && (
                  <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-semibold text-slate-800 dark:text-zinc-200">
                    {inc.commercial_priority}
                  </span>
                )}
                {inc.evidence_confidence && (
                  <span className="text-slate-500 dark:text-zinc-400">Confidence: {inc.evidence_confidence}</span>
                )}
                <span className="text-slate-400 dark:text-zinc-500">·</span>
                <span className="text-slate-600 dark:text-zinc-400 capitalize">
                  {(inc.incident_type_v2 || inc.attack_type || "unknown").replace(/_/g, " ")}
                </span>
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-zinc-100">{inc.victim}</h2>
                {inc.company?.verified_domain ? (
                  <span className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                    <Globe size={11} />
                    {inc.company.verified_domain}
                  </span>
                ) : (
                  <span className="rounded bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                    {inc.entity_resolution_status === "resolved" ? "Domain unverified" : "Unresolved entity"}
                  </span>
                )}
                {otherIncidents.length > 0 && (
                  <select
                    aria-label="Switch to another incident for this company"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) onSelectIncident(e.target.value);
                    }}
                    className="h-6 rounded border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-2 text-[11px] font-medium text-indigo-900 dark:text-indigo-200"
                  >
                    <option value="">Other incidents ({otherIncidents.length})</option>
                    {otherIncidents.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.event_date || "Undated"} — {(o.incident_type_v2 || o.attack_type).replace(/_/g, " ")} ({o.recommended_next_action})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-zinc-400">
                <span>
                  {inc.country} · {inc.company?.industry || inc.sector}
                  {inc.company?.employee_band ? ` · ${inc.company.employee_band} emp` : ""}
                </span>
                <span>·</span>
                <span title={formatTimestampLocal(inc.last_material_update_at || inc.reported_date)}>
                  Updated {formatRelativeTime(inc.last_material_update_at || inc.reported_date)}
                </span>
                <span>·</span>
                <span>
                  {inc.independent_source_count ?? 1} independent source{(inc.independent_source_count ?? 1) === 1 ? "" : "s"} /{" "}
                  {inc.article_count ?? inc.source_count ?? 1} article{(inc.article_count ?? inc.source_count ?? 1) === 1 ? "" : "s"}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void onToggleSave(inc, saveVisibility, saveFollowUpDays)}
                disabled={bookmarkingId === inc.id}
                className={`h-8 gap-1 px-2.5 text-xs ${inc.is_saved ? "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200" : ""}`}
                aria-label={inc.is_saved ? "Remove bookmark" : "Save incident"}
              >
                <Bookmark size={13} fill={inc.is_saved ? "currentColor" : "none"} />
                {inc.is_saved ? "Saved" : "Save"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void handleCopyMarkdown()}
                disabled={dossierLoading && !dossier}
                className={`h-8 gap-1 px-2.5 text-xs ${copiedMd ? "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200" : ""}`}
                title="Copy full incident context and dossier data as Markdown (.md)"
                aria-label="Copy incident markdown"
              >
                {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                {copiedMd ? "Copied" : "Copy MD"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await onRunDeepBrief(inc);
                    await loadDossier({ silent: true });
                    setActionMsg({ kind: "ok", text: "Analyzed sources & updated structured dossier." });
                  } catch (err) {
                    setActionMsg({ kind: "err", text: err instanceof Error ? err.message : "Brief refresh failed." });
                  }
                }}
                disabled={enrichingId === inc.id}
                className="h-8 gap-1 px-2.5 text-xs"
              >
                {enrichingId === inc.id ? <LoaderCircle size={13} className="animate-spin" /> : <Wand2 size={13} />}
                {enrichingId === inc.id
                  ? "Refreshing..."
                  : inc.deep_brief_status === "ready"
                    ? "Refresh Brief"
                    : "Analyze Sources"}
              </Button>
              <button
                type="button"
                role="switch"
                aria-checked={autoRefreshBrief}
                onClick={onToggleAutoRefreshBrief}
                title={
                  autoRefreshBrief
                    ? "Auto-refresh brief on open is ON (click to disable)"
                    : "Auto-refresh brief on open is OFF (click to enable)"
                }
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                  autoRefreshBrief
                    ? "border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/75 dark:bg-indigo-500/12 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25"
                    : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-500 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                }`}
              >
                <span>Auto</span>
                <span
                  className={`relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full transition-colors ${
                    autoRefreshBrief ? "bg-indigo-600" : "bg-slate-300 dark:bg-zinc-700"
                  }`}
                >
                  <span
                    className={`inline-block size-2.5 rounded-full bg-white dark:bg-[#111114] shadow transition-transform ${
                      autoRefreshBrief ? "translate-x-3" : "translate-x-0.5"
                    }`}
                  />
                </span>
              </button>
              <Button
                size="sm"
                variant="outline"
                onClick={onClose}
                aria-label="Close incident detail"
                className="h-8 px-2"
              >
                <X size={15} />
              </Button>
            </div>
          </div>

          {/* Factual Bullets + Primary CTA boxes (Why MeshDefend & Recommended Next Step) */}
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/45 dark:bg-indigo-500/10 px-3 py-2 text-xs">
              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-indigo-900 dark:text-indigo-200">
                <span>Why MeshDefend?</span>
                {primaryEvidenceUrl && (
                  <a
                    href={primaryEvidenceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium normal-case text-indigo-700 dark:text-indigo-300 hover:underline"
                  >
                    Source <ExternalLink size={10} />
                  </a>
                )}
              </div>
              <p className="mt-1 leading-snug text-slate-800 dark:text-zinc-200">
                {inc.why_meshdefend || "Pending evaluation of operational dependencies and recovery posture."}
              </p>
            </div>

            <div className={`rounded-lg border px-3 py-2 text-xs ${actionMeta.style}`}>
              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide">
                <span>Recommended Next Step: {actionMeta.label}</span>
                <span className="rounded bg-white/75 dark:bg-zinc-900/75 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 dark:text-zinc-200">
                  {inc.engagement_status || "UNCLAIMED"}
                </span>
              </div>
              <p className="mt-1 leading-snug">
                {inc.action_blocker_reasons?.[0] ||
                  (isOutreachReady
                    ? "All 9 gates passed — ready for human claim, draft review, and approval."
                    : "Review missing gate requirements in Outreach tab.")}
              </p>
            </div>
          </div>

          {/* 14-day Account Claim Pill */}
          <div className="mt-2.5">
            <OutreachLockBadge
              company={inc.victim}
              sourceEntityType="cyber_incident"
              sourceEntityId={inc.id}
            />
          </div>

          {enrichingId === inc.id && (
            <div className="mt-2 flex items-center gap-2 rounded-md border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/12 px-2.5 py-1.5 text-xs text-indigo-800 dark:text-indigo-200">
              <LoaderCircle size={13} className="shrink-0 animate-spin" />
              <span>Refreshing brief &amp; analyzing latest sources...</span>
            </div>
          )}

          {actionMsg && (
            <div
              className={`mt-2 flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs ${
                actionMsg.kind === "err"
                  ? "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300"
                  : "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
              }`}
            >
              <span>{actionMsg.text}</span>
              <button type="button" onClick={() => setActionMsg(null)} className="ml-2 font-semibold">
                ×
              </button>
            </div>
          )}

          {/* 5 Section Tabs (Overview & Fit merged, Timeline separate, Outreach, Evidence, Team collaboration) */}
          <div className="mt-3 -mb-4 flex gap-1 overflow-x-auto border-t border-slate-100 dark:border-zinc-800/70 pt-2 text-xs">
            {[
              { id: "overview", label: `Overview & Fit (${currentCapMatches.length})` },
              { id: "timeline", label: `Timeline (${timeline.length})` },
              { id: "outreach", label: "Outreach" },
              { id: "evidence", label: `Evidence (${articles.length || inc.source_count})` },
              { id: "collab", label: "Team collaboration" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id as DrawerTab)}
                className={`whitespace-nowrap rounded-t-md border-b-2 px-3 py-2 font-medium transition-colors ${
                  activeTab === t.id
                    ? "border-slate-900 text-slate-900 dark:text-zinc-100"
                    : "border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* DRAWER BODY */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 pb-24 text-xs">
          {dossierLoading && !dossier && (activeTab !== "overview" || !(inc.verified_attack_facts || inc.summary || inc.factual_summary_short)) ? (
            <div className="flex items-center justify-center py-14 text-slate-500 dark:text-zinc-400">
              <LoaderCircle size={18} className="mr-2 animate-spin" /> Loading structured dossier...
            </div>
          ) : dossierError && !dossier && activeTab !== "overview" ? (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 p-3 text-rose-800 dark:text-rose-300">
              {dossierError}{" "}
              <button type="button" onClick={() => void loadDossier()} className="font-semibold underline">
                Retry
              </button>
            </div>
          ) : activeTab === "overview" ? (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Factual Incident Summary
                  </h3>
                  {primaryEvidenceUrl && (
                    <a
                      href={primaryEvidenceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      Verify source <ExternalLink size={11} />
                    </a>
                  )}
                </div>
                <p className="leading-relaxed text-slate-800 dark:text-zinc-200">
                  {(() => {
                    const raw = inc.verified_attack_facts || inc.factual_summary_short || inc.summary || "";
                    return inc.verification_status === "CONFIRMED" ? raw : raw.replace(/^VERIFIED:\s*/i, "");
                  })()}
                </p>
                {inc.updates_detail && (
                  <p className="mt-1 rounded-md border border-slate-200/80 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700 dark:text-zinc-300">
                    <strong className="text-slate-900 dark:text-zinc-100">Updates:</strong> {inc.updates_detail}
                  </p>
                )}
              </section>

              {(() => {
                const extraItems = resolveExtraInfoItems({ inc, articles, evidence });
                return (
                  <section className="space-y-1.5 rounded-lg border border-slate-200/90 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        Extra Info
                      </h3>
                      <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                        Additional details not listed in summary
                      </span>
                    </div>
                    {extraItems.length > 0 ? (
                      extraItems.length === 1 ? (
                        <p className="leading-relaxed text-slate-700 dark:text-zinc-300">{extraItems[0]}</p>
                      ) : (
                        <ul className="list-disc space-y-1 pl-4 leading-relaxed text-slate-700 dark:text-zinc-300">
                          {extraItems.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      )
                    ) : enrichingId === inc.id ? (
                      <p className="inline-flex items-center gap-1.5 text-[11px] text-indigo-700 dark:text-indigo-300">
                        <LoaderCircle size={12} className="animate-spin" />
                        Extracting unmentioned incident details from sources...
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        No additional unmentioned incident details disclosed beyond the primary summary.
                      </p>
                    )}
                  </section>
                );
              })()}

              <section className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Business Impact
                    </span>
                    <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:text-zinc-300">
                      {inc.business_impact_status || "UNKNOWN"}
                    </span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-800 dark:text-zinc-200">
                    {inc.business_impact_short || inc.disruption_downtime || "Not confirmed in public disclosures."}
                  </p>
                  {inc.downtime_text && (
                    <div className="mt-1.5 text-[11px] text-slate-600 dark:text-zinc-400">
                      <strong>Duration:</strong> {inc.downtime_text}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Recovery Status
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${recMeta.style}`}>
                      {recMeta.label}
                    </span>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-800 dark:text-zinc-200">
                    {inc.recovery_status || "Recovery posture unknown."}
                  </p>
                  <div className="mt-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
                    As of: {formatTimestampLocal(inc.recovery_as_of || inc.reported_date)}
                  </div>
                </div>
              </section>

              {((inc.affected_services?.length ?? 0) > 0 || (inc.affected_systems?.length ?? 0) > 0) && (
                <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Affected Services &amp; Systems
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {(inc.affected_services ?? []).map((svc) => (
                      <span
                        key={`svc-${svc}`}
                        className="rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-900 dark:text-indigo-200"
                      >
                        Service: {svc}
                      </span>
                    ))}
                    {(inc.affected_systems ?? []).map((sys) => (
                      <span
                        key={`sys-${sys}`}
                        className="rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 px-2.5 py-0.5 text-[11px] text-slate-800 dark:text-zinc-200"
                      >
                        System: {sys}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {/* Collapsible Unknowns (expanded automatically if blocking) */}
              <section className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/45 dark:bg-amber-500/10">
                <button
                  type="button"
                  onClick={() => setShowUnknowns((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-medium text-amber-950 dark:text-amber-100"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {showUnknowns ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    Unknowns &amp; Unconfirmed Facts (Do Not Infer)
                  </span>
                  <span className="text-[11px] text-amber-800 dark:text-amber-300">
                    {(inc.unknowns_json?.length ?? 0) > 0 ? `${inc.unknowns_json?.length} items` : "Details"}
                  </span>
                </button>
                {showUnknowns && (
                  <div className="border-t border-amber-200/70 dark:border-amber-500/25 px-3.5 py-2.5 text-amber-950 dark:text-amber-100">
                    {(inc.unknowns_json?.length ?? 0) > 0 ? (
                      <ul className="list-disc space-y-1 pl-4">
                        {inc.unknowns_json?.map((u, idx) => <li key={idx}>{u}</li>)}
                      </ul>
                    ) : (
                      <p>{inc.not_confirmed || "Impact, backup posture, and full restoration timeline unverified."}</p>
                    )}
                  </div>
                )}
              </section>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-3">
                <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Event date: {inc.event_date_start || inc.incident_date || "Unknown"} · First disclosed:{" "}
                  {inc.first_public_disclosure || inc.reported_date}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAction}
                    onClick={() =>
                      void postAction(
                        `/api/cyber-incidents/${encodeURIComponent(inc.id)}/override`,
                        {
                          manualArchived: !inc.manual_archived,
                          rationale: inc.manual_archived ? "Restored from archive by analyst" : "Archived from active sales queue",
                        },
                        inc.manual_archived ? "Restored from archive." : "Archived from active queue (bookmark preserved).",
                      )
                    }
                    className="h-7 gap-1 px-2.5 text-[11px]"
                  >
                    <Archive size={12} />
                    {inc.manual_archived ? "Restore from Archive" : "Archive"}
                  </Button>
                </div>
              </div>

              {/* MERGED SECTION 2: MESHDEFEND FIT & ACCOUNT ICP */}
              <div className="space-y-4 border-t border-slate-200 dark:border-zinc-800 pt-4">
              {/* Current & Scoped Capability Matches */}
              <section className="space-y-2.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                  Supported Current &amp; Scoped MeshDefend Fit
                </h3>
                {inc.current_relevance !== "NONE" && inc.resoc_operational_fit && (
                  <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10 px-3 py-2 text-indigo-950 dark:text-indigo-100">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-900 dark:text-indigo-200">
                      Operational Fit Hypothesis
                    </div>
                    <p className="mt-1 leading-relaxed">{inc.resoc_operational_fit}</p>
                  </div>
                )}
                {inc.current_relevance !== "NONE" && (inc.outreach_sensitivity_reason || inc.buyer_role_suggested || inc.people_to_contact) && (
                  <div className="grid gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3 sm:grid-cols-2">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        Outreach Sensitivity ({inc.outreach_sensitivity})
                      </div>
                      <p className="mt-0.5 text-slate-700 dark:text-zinc-300">{inc.outreach_sensitivity_reason || "Evaluate before outreach."}</p>
                    </div>
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        Buyer Roles &amp; Target Contacts
                      </div>
                      <p className="mt-0.5 text-slate-700 dark:text-zinc-300">
                        {inc.buyer_role_suggested}
                        {inc.people_to_contact ? ` — ${inc.people_to_contact}` : ""}
                      </p>
                    </div>
                  </div>
                )}
                {currentCapMatches.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 text-slate-700 dark:text-zinc-300">
                    No current product fit established from available evidence. Generic prevention, detection, or breach cleanup are explicitly excluded.
                  </div>
                ) : (
                  currentCapMatches.map((m) => (
                    <div key={m.capability_id} className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-zinc-100">{m.label}</span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              m.availability === "current"
                                ? "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
                                : "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200"
                            }`}
                          >
                            {m.availability}
                          </span>
                          <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-700 dark:text-zinc-300">
                            {m.support_status}
                          </span>
                        </div>
                      </div>
                      <p className="text-slate-700 dark:text-zinc-300">
                        <strong>Observed signal:</strong> {m.observed_consequence}
                      </p>
                      <p className="text-indigo-900 dark:text-indigo-200">
                        <strong>Discovery hypothesis:</strong> {m.assessment_use_case}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        <strong>Boundaries / prerequisites:</strong> {m.prerequisites_limitations}
                      </p>
                    </div>
                  ))
                )}
              </section>

              {/* Strategic Roadmap Signals (Separated visually) */}
              {roadmapMatches.length > 0 && (
                <section className="space-y-2 rounded-lg border border-dashed border-slate-300 dark:border-zinc-700 bg-slate-50/70 dark:bg-[#17171B] p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-zinc-400">
                      Strategic / Roadmap Relevance Only (Do Not Pitch as GA)
                    </h3>
                    <span className="rounded bg-slate-200 dark:bg-zinc-700 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 dark:text-zinc-200">
                      ROADMAP
                    </span>
                  </div>
                  {roadmapMatches.map((m) => (
                    <div key={m.capability_id} className="space-y-1 text-slate-700 dark:text-zinc-300">
                      <div className="font-semibold">{m.label}</div>
                      <p>{m.assessment_use_case}</p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">{m.prerequisites_limitations}</p>
                    </div>
                  ))}
                </section>
              )}

              {/* Company Verification & Analyst Editor */}
              <section className="space-y-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Company Profile &amp; Verification
                  </h3>
                </div>
                <p className="text-slate-500 dark:text-zinc-400">
                  {inc.company?.verified_domain
                    ? `Verified domain: ${inc.company.verified_domain} · Sector: ${inc.company.industry || inc.sector || "Unknown"}`
                    : "Verify company domain, sector, headcount, or warm/partner routes below."}
                </p>

                {inc.company_id && (
                  <div className="grid gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-2.5 sm:grid-cols-2">
                    <input
                      value={companyDomainInput}
                      onChange={(e) => setCompanyDomainInput(e.target.value)}
                      placeholder="Verified domain (e.g. company.com)"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <input
                      value={companyIndustryInput}
                      onChange={(e) => setCompanyIndustryInput(e.target.value)}
                      placeholder="Industry / sector"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <input
                      value={companyEmployeeBandInput}
                      onChange={(e) => setCompanyEmployeeBandInput(e.target.value)}
                      placeholder="Employee count (e.g. 1200)"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <select
                      aria-label="CRM account status"
                      value={companyCrmStatusInput}
                      onChange={(e) => setCompanyCrmStatusInput(e.target.value)}
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                    >
                      <option value="unknown">CRM check: Unknown</option>
                      <option value="clear">CRM check: Clear (No conflict)</option>
                      <option value="existing_owner">CRM: Existing Account Owner</option>
                      <option value="partner_managed">CRM: Partner Managed</option>
                      <option value="active_deal">CRM: Active Deal (Blocks cold pitch)</option>
                    </select>
                    <input
                      value={warmIntroInput}
                      onChange={(e) => setWarmIntroInput(e.target.value)}
                      placeholder="Verified warm intro route (if any)"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <input
                      value={partnerRouteInput}
                      onChange={(e) => setPartnerRouteInput(e.target.value)}
                      placeholder="Verified partner route (if any)"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <select
                      aria-label="Account outreach suppression status"
                      value={companySuppressionInput}
                      onChange={(e) => setCompanySuppressionInput(e.target.value)}
                      className="h-7 rounded border border-rose-200 dark:border-rose-500/25 bg-white dark:bg-[#111114] px-2 text-xs"
                    >
                      <option value="none">Suppression: None</option>
                      <option value="opt_out">Suppression: Opt-out</option>
                      <option value="legal_block">Suppression: Legal Block</option>
                      <option value="crm_block">Suppression: CRM Owner Block</option>
                      <option value="manual_dnc">Suppression: Do Not Contact</option>
                    </select>
                    <input
                      value={companySuppressionReason}
                      onChange={(e) => setCompanySuppressionReason(e.target.value)}
                      placeholder="Suppression note / reason"
                      className="h-7 rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                    <div className="sm:col-span-2 flex justify-end">
                      <Button size="sm" variant="outline" disabled={busyAction} onClick={handleSaveCompanyProfile} className="h-7 text-[11px]">
                        Save Account &amp; Recompute Gates
                      </Button>
                    </div>
                  </div>
                )}
              </section>

              {/* Audited Reviewer Override */}
              <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-zinc-400">
                  Audited Qualification Override
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Override product relevance or record rationale. Server safety gates (active crisis, suppression, verified route) cannot be bypassed.
                </p>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Override relevance"
                    value={overrideRelevance}
                    onChange={(e) => setOverrideRelevance(e.target.value)}
                    className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="">Keep computed relevance ({inc.current_relevance})</option>
                    <option value="HIGH">Set Current Relevance: HIGH</option>
                    <option value="POTENTIAL">Set Current Relevance: POTENTIAL</option>
                    <option value="NONE">Set Current Relevance: NONE</option>
                  </select>
                  <input
                    value={overrideRationale}
                    onChange={(e) => setOverrideRationale(e.target.value)}
                    placeholder="Required audit rationale..."
                    className="h-7 min-w-[200px] flex-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  />
                  <Button
                    size="sm"
                    disabled={busyAction || overrideRationale.trim().length < 4}
                    onClick={() =>
                      void postAction(
                        `/api/cyber-incidents/${encodeURIComponent(inc.id)}/override`,
                        {
                          rationale: overrideRationale.trim(),
                          ...(overrideRelevance ? { overrideRelevance } : {}),
                        },
                        "Recorded audited override and recomputed gates.",
                      )
                    }
                    className="h-7 text-[11px]"
                  >
                    Apply Override
                  </Button>
                </div>
              </section>
              </div>
            </div>
          ) : activeTab === "timeline" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 py-2">
                <div className="text-xs text-slate-700 dark:text-zinc-300">
                  <strong>Independent sources:</strong> {inc.independent_source_count ?? 1} ·{" "}
                  <strong>Total linked articles:</strong> {articles.length || inc.article_count || inc.source_count || 1}
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={showAllCoverage}
                    onChange={(e) => setShowAllCoverage(e.target.checked)}
                  />
                  Show duplicate/syndicated coverage
                </label>
              </div>

              {/* Follow-up Monitoring Status & Lawful Search */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-zinc-100">
                    Follow-up Monitor:{" "}
                    {inc.followup_job?.watch_enabled
                      ? inc.followup_job.paused
                        ? "Paused"
                        : `Active (${inc.followup_job.cadence_tier})`
                      : "Inactive"}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                    Last checked: {inc.followup_job?.last_checked_at ? formatRelativeTime(inc.followup_job.last_checked_at) : "Never"} ·
                    Next review: {inc.followup_job?.next_review_at ? new Date(inc.followup_job.next_review_at).toLocaleDateString() : "—"}
                  </div>
                  {inc.followup_job?.last_error && (
                    <div className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">{inc.followup_job.last_error}</div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {dossier?.manualSearchUrl && (
                    <a
                      href={dossier.manualSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                    >
                      <FileSearch size={12} /> Manual Verify
                    </a>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAction}
                    onClick={() =>
                      void postAction(
                        `/api/cyber-incidents/${encodeURIComponent(inc.id)}/followup-watch`,
                        { runNow: true },
                        "Executed targeted follow-up check.",
                      )
                    }
                    className="h-7 text-[11px]"
                  >
                    Run Check Now
                  </Button>
                </div>
              </div>

              {/* Append-Only Chronological Events */}
              <div className="space-y-2.5">
                {visibleTimeline.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-4 text-slate-500 dark:text-zinc-400">
                    Initial detection recorded ({inc.first_public_disclosure || inc.reported_date}). No subsequent material updates yet.
                  </div>
                ) : (
                  visibleTimeline.map((u) => (
                    <div
                      key={u.id}
                      className={`rounded-lg border p-3 ${
                        u.update_type === "CONFLICT"
                          ? "border-rose-300 dark:border-rose-500/35 bg-rose-50/40 dark:bg-rose-500/10"
                          : u.update_type === "CORRECTION"
                            ? "border-amber-300 dark:border-amber-500/35 bg-amber-50/40 dark:bg-amber-500/10"
                            : u.material
                              ? "border-indigo-200 dark:border-indigo-500/30 bg-white dark:bg-[#111114]"
                              : "border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B]"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded bg-slate-900 dark:bg-white px-1.5 py-0.5 text-[10px] font-semibold text-white dark:text-zinc-950">
                          {u.update_type}
                        </span>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                          {u.event_at ? `Event: ${String(u.event_at).slice(0, 10)} · ` : ""}
                          Reported: {u.reported_at ? formatTimestampLocal(u.reported_at) : "—"}
                        </div>
                      </div>
                      <p className="mt-1.5 font-medium text-slate-900 dark:text-zinc-100">{u.change_summary}</p>
                      {u.prior_facts && u.new_facts && (u.prior_facts.recovery || u.new_facts.recovery) && (
                        <div className="mt-1 text-[11px] text-slate-600 dark:text-zinc-400">
                          State: <code>{u.prior_facts.recovery || "?"}</code> →{" "}
                          <code>{u.new_facts.recovery || "?"}</code>
                        </div>
                      )}
                      {Array.isArray(u.source_urls) && u.source_urls.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {u.source_urls.map((srcUrl: string) => (
                            <a
                              key={srcUrl}
                              href={srcUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] text-indigo-700 dark:text-indigo-300 hover:underline"
                            >
                              Evidence link <ExternalLink size={10} />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : activeTab === "outreach" ? (
            <div className="space-y-4">
              {/* Purpose Explainer Banner */}
              <div
                className={`rounded-lg border px-3 py-2.5 ${
                  isOutreachReady
                    ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/12 text-emerald-950 dark:text-emerald-100"
                    : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-800 dark:text-zinc-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[11px] uppercase tracking-wide">
                    {isOutreachReady ? "Ready for Human Approval" : `Outreach Gated — ${actionMeta.label}`}
                  </span>
                  <span className="text-[11px] font-medium">
                    {passedGates.length}/{gates.length || 9} gates passed · Claim:{" "}
                    {inc.active_claim?.active
                      ? inc.active_claim.is_mine
                        ? "Claimed by you (14d)"
                        : `Claimed by ${inc.active_claim.claimed_by_name || "teammate"}`
                      : "Unclaimed (use Claim bar above)"}
                  </span>
                </div>
                <p className="mt-1 text-[11px] opacity-85">
                  This workspace gates sales engagement: verify all 9 readiness checks, confirm CRM clearance and a verified contact route, then review/approve a ≤80-word non-alarmist message (nothing is ever auto-sent).
                </p>
              </div>

              {/* Scannable Mandatory Readiness Gates */}
              <section className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Readiness Blockers ({failedGates.length}) &amp; Passing Gates ({passedGates.length})
                  </h3>
                  {passedGates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllGates((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      {showAllGates ? (
                        <>
                          <ChevronDown size={12} /> Hide {passedGates.length} passed gate(s)
                        </>
                      ) : (
                        <>
                          <ChevronRight size={12} /> Show {passedGates.length} passed gate(s)
                        </>
                      )}
                    </button>
                  )}
                </div>

                {failedGates.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-md border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/50 dark:bg-emerald-500/10 px-3 py-2 text-emerald-950 dark:text-emerald-100">
                    <CheckCircle2 size={14} className="shrink-0 text-emerald-700 dark:text-emerald-300" />
                    <span className="font-medium">All 9 mandatory outreach readiness gates passed.</span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {failedGates.map((g) => (
                      <div
                        key={g.gate}
                        className="flex items-start gap-2 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50/50 dark:bg-amber-500/10 px-2.5 py-1.5 text-amber-950 dark:text-amber-100"
                      >
                        <XCircle size={14} className="mt-0.5 shrink-0 text-amber-700 dark:text-amber-300" />
                        <div>
                          <div className="font-medium">{g.label}</div>
                          <div className="text-[11px] opacity-85">{g.reason}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {showAllGates && passedGates.length > 0 && (
                  <div className="space-y-1.5 border-t border-slate-100 dark:border-zinc-800/70 pt-2">
                    {passedGates.map((g) => (
                      <div
                        key={g.gate}
                        className="flex items-start gap-2 rounded-md border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/10 px-2.5 py-1.5 text-emerald-950 dark:text-emerald-100"
                      >
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-700 dark:text-emerald-300" />
                        <div>
                          <div className="font-medium">{g.label}</div>
                          <div className="text-[11px] opacity-85">{g.reason}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Suggested Buyer Role, Route & CRM Verification */}
              <section className="space-y-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                  Target Buyer Function, Verified Route &amp; CRM Check
                </h3>
                <p className="text-slate-700 dark:text-zinc-300">
                  <strong>Suggested buyer functions:</strong>{" "}
                  {inc.buyer_role_suggested || "CIO / Head of IT · CISO / Head of Cyber Resilience"}
                </p>
                <div className={`grid gap-2 ${inc.company_id ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">Outreach Route</label>
                    <select
                      aria-label="Outreach route"
                      value={outreachRouteInput}
                      onChange={(e) => setOutreachRouteInput(e.target.value)}
                      className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                    >
                      <option value="unverified">Unverified (Title Only — Blocks Ready)</option>
                      <option value="existing_owner">Existing Account Owner</option>
                      <option value="warm_intro">Warm Introduction</option>
                      <option value="partner">Verified Partner Route</option>
                      <option value="direct_verified">Verified Business Contact</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                      Verified Contact (Name &amp; Business Email)
                    </label>
                    <input
                      value={verifiedContactInput}
                      onChange={(e) => setVerifiedContactInput(e.target.value)}
                      placeholder="e.g. Jane Doe <jane@company.com>"
                      className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 px-2 text-xs"
                    />
                  </div>
                  {inc.company_id && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">CRM Clearance Check</label>
                      <select
                        aria-label="CRM status check"
                        value={companyCrmStatusInput}
                        onChange={(e) => setCompanyCrmStatusInput(e.target.value)}
                        className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                      >
                        <option value="unknown">Unknown (Blocks Ready)</option>
                        <option value="clear">Clear — Net New Prospect</option>
                        <option value="existing_owner">Existing Owner (Coordinate)</option>
                        <option value="partner_managed">Partner Managed</option>
                        <option value="active_deal">Active Deal (Do Not Cold Outreach)</option>
                      </select>
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAction}
                    onClick={() => void handleSaveRouteAndCrm()}
                    className="h-7 text-[11px]"
                  >
                    Save Route &amp; CRM Check
                  </Button>
                </div>
              </section>

              {/* Draft Preparation & Human Approval */}
              <section className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Outreach Draft &amp; Human Approval (Never Auto-Sent)
                    </h3>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Approval status: <strong>{wf?.approval_status || "none"}</strong> · Words:{" "}
                      <span className={draftWordCount > 80 ? "font-semibold text-rose-700 dark:text-rose-300" : "text-slate-700 dark:text-zinc-300"}>
                        {draftWordCount}/80
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction || !canPrepareDraft}
                      title={
                        !canPrepareDraft
                          ? "Drafting requires resolved entity, CONFIRMED verification, and HIGH MeshDefend fit"
                          : "Generate evidence-aligned <=80w draft"
                      }
                      onClick={() =>
                        void postAction(
                          `/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`,
                          { action: "generate_draft" },
                          "Generated non-alarmist draft suggestion.",
                        )
                      }
                      className="h-7 text-[11px]"
                    >
                      Generate Neutral Draft
                    </Button>
                  </div>
                </div>

                {wf?.invalidation_reason && (
                  <div className="rounded border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-2.5 py-1.5 text-[11px] text-rose-800 dark:text-rose-300">
                    Prior approval invalidated: {wf.invalidation_reason}
                  </div>
                )}

                {!canPrepareDraft && !wf?.draft_body ? (
                  <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 text-[11px] text-slate-600 dark:text-zinc-400">
                    Draft editor stays locked until this record has a <strong>resolved company entity</strong>,{" "}
                    <strong>CONFIRMED incident evidence</strong>, and <strong>HIGH MeshDefend capability fit</strong>{" "}
                    (no speculative or assumed recovery copy is pre-filled).
                  </div>
                ) : (
                  <>
                    <input
                      value={draftSubject}
                      onChange={(e) => setDraftSubject(e.target.value)}
                      placeholder="Email subject line..."
                      className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 px-2.5 text-xs font-medium"
                    />
                    <textarea
                      rows={4}
                      value={draftBody}
                      onChange={(e) => setDraftBody(e.target.value)}
                      placeholder="Evidence-grounded, non-alarmist outreach message (target <= 80 words, 1 CTA)..."
                      className="w-full rounded border border-slate-200 dark:border-zinc-800 p-2.5 text-xs"
                    />
                  </>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction || !canPrepareDraft || draftBody.trim().length < 15}
                      onClick={() =>
                        void postAction(
                          `/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`,
                          { action: "submit_review", draft_subject: draftSubject, draft_body: draftBody },
                          "Submitted draft for reviewer approval.",
                        )
                      }
                      className="h-7 text-[11px]"
                    >
                      Submit for Review
                    </Button>
                    <Button
                      size="sm"
                      disabled={busyAction || !isOutreachReady || draftBody.trim().length < 15}
                      title={!isOutreachReady ? "Blocked until all 9 readiness gates pass" : "Approve draft (Approver/Admin)"}
                      onClick={() =>
                        void postAction(
                          `/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`,
                          { action: "approve", draft_subject: draftSubject, draft_body: draftBody },
                          "Draft approved for human outreach.",
                        )
                      }
                      className="h-7 bg-emerald-700 text-[11px] text-white hover:bg-emerald-800 disabled:opacity-45"
                    >
                      Approve Draft
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!isApproved}
                      title={!isApproved ? "Only human-approved drafts can be copied for outreach" : "Copy approved message"}
                      onClick={() => {
                        void navigator.clipboard.writeText(`Subject: ${draftSubject}\n\n${draftBody}`);
                        setActionMsg({ kind: "ok", text: "Copied approved draft to clipboard." });
                      }}
                      className="h-7 gap-1 text-[11px]"
                    >
                      <Copy size={11} /> Copy Approved Draft
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction || !isApproved}
                      onClick={() =>
                        void postAction(
                          `/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`,
                          { action: "log_engagement", engagement_status: "CONTACTED", note: "Manual first touch sent" },
                          "Logged manual contact outcome.",
                        )
                      }
                      className="h-7 text-[11px]"
                    >
                      Log Contacted
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyAction}
                      onClick={() =>
                        void postAction(
                          `/api/cyber-incidents/${encodeURIComponent(inc.id)}/outreach-draft`,
                          { action: "log_engagement", engagement_status: "DO_NOT_CONTACT", note: "Marked Do Not Contact" },
                          "Account suppressed as Do Not Contact.",
                        )
                      }
                      className="h-7 border-rose-200 dark:border-rose-500/25 text-[11px] text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                    >
                      Do Not Contact
                    </Button>
                  </div>
                </div>

                {!isOutreachReady && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    Approve &amp; outbound outreach actions stay disabled until all 9 readiness gates pass.
                  </p>
                )}
              </section>
            </div>
          ) : activeTab === "evidence" ? (
            <div className="space-y-4">
              <section className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                  Traceable Evidence Claims ({evidence.length})
                </h3>
                {evidence.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 text-slate-600 dark:text-zinc-400">
                    No structured excerpts extracted yet. Click <strong>Analyze Sources</strong> above to fetch permitted articles cleanly.
                  </div>
                ) : (
                  evidence.map((ev) => (
                    <div key={ev.id} className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-slate-900 dark:bg-white px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white dark:text-zinc-950">
                            {ev.assertion_status}
                          </span>
                          <span className="font-medium text-slate-800 dark:text-zinc-200">{ev.publisher}</span>
                          <span className="text-[11px] text-slate-400 dark:text-zinc-500">({ev.source_type})</span>
                        </div>
                        {ev.article_url && (
                          <a
                            href={ev.article_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-indigo-700 dark:text-indigo-300 hover:underline"
                          >
                            Source <ExternalLink size={10} />
                          </a>
                        )}
                      </div>
                      <p className="italic text-slate-700 dark:text-zinc-300">&ldquo;{ev.excerpt}&rdquo;</p>
                    </div>
                  ))
                )}
              </section>

              <section className="space-y-2 border-t border-slate-100 dark:border-zinc-800/70 pt-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Linked Source Articles ({articles.length})
                  </h3>
                  {articles.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllArticles((v) => !v)}
                      className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      {showAllArticles ? "Show fewer" : `Show all ${articles.length}`}
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {displayedArticles.map((art) => (
                    <div
                      key={art.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-900 dark:text-zinc-100">{art.publisher}</span>
                          <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400">
                            {art.source_type} · {art.relationship}
                          </span>
                          {art.review_status === "needs_review" && (
                            <span className="rounded bg-rose-100 dark:bg-rose-500/18 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:text-rose-300">
                              Needs Review
                            </span>
                          )}
                        </div>
                        <a
                          href={art.canonical_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 block truncate text-slate-700 dark:text-zinc-300 hover:text-indigo-700 dark:hover:text-indigo-200 hover:underline"
                        >
                          {art.title}
                        </a>
                      </div>
                      {articles.length > 1 && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyAction}
                          onClick={() =>
                            void postAction(
                              `/api/cyber-incidents/${encodeURIComponent(inc.id)}/split`,
                              { articleId: art.id, reason: "Split from Evidence inspector" },
                              "Split article into a separate incident.",
                            )
                          }
                          title="Split into separate incident"
                          className="h-7 gap-1 px-2 text-[11px]"
                        >
                          <Split size={11} /> Split
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3">
                <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-zinc-400">
                  Merge Duplicate Incident Into Another Record
                </h3>
                <div className="flex gap-2">
                  <input
                    value={mergeTargetId}
                    onChange={(e) => setMergeTargetId(e.target.value)}
                    placeholder="Target canonical incident ID..."
                    className="h-7 flex-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busyAction || !mergeTargetId.trim()}
                    onClick={() =>
                      void postAction(
                        `/api/cyber-incidents/merge`,
                        { sourceIncidentId: inc.id, targetIncidentId: mergeTargetId.trim() },
                        `Merged into ${mergeTargetId.trim()}.`,
                      )
                    }
                    className="h-7 gap-1 text-[11px]"
                  >
                    <GitMerge size={11} /> Merge
                  </Button>
                </div>
              </section>
            </div>
          ) : (
            /* Tab 6: Team collaboration (human tags w/ tooltips, bookmark scope, snooze, TeamCollabPanel, Super Intel handoff) */
            <div className="space-y-4">
              <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3 text-[11px] text-slate-700 dark:text-zinc-300">
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-900 dark:text-zinc-100">
                  <Info size={13} /> Human Signal Tags &amp; Bookmarks (Subjective — Never Override Server Readiness)
                </div>
                <div className="grid gap-1 sm:grid-cols-2">
                  <div><strong>Useful:</strong> Manually bookmarked signal by teammate.</div>
                  <div><strong>Outreach:</strong> Flagged for GTM review (not readiness).</div>
                  <div><strong>Content:</strong> Possible editorial topic (not publish permission).</div>
                  <div><strong>Urgent:</strong> Internal team priority (not crisis or send auth).</div>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-200 dark:border-zinc-800 pt-2">
                  <select
                    aria-label="Bookmark visibility"
                    value={saveVisibility}
                    onChange={(e) => setSaveVisibility(e.target.value as "team" | "private")}
                    className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11px]"
                  >
                    <option value="team">Team Saved (Shared)</option>
                    <option value="private">Private (Only Me)</option>
                  </select>
                  <select
                    aria-label="Follow-up snooze"
                    value={saveFollowUpDays}
                    onChange={(e) => setSaveFollowUpDays(e.target.value)}
                    className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11px]"
                  >
                    <option value="">No snooze reminder</option>
                    <option value="3">Snooze reminder 3 days</option>
                    <option value="7">Snooze reminder 7 days</option>
                    <option value="14">Snooze reminder 14 days</option>
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void onToggleSave(inc, saveVisibility, saveFollowUpDays)}
                    className="h-7 text-[11px]"
                  >
                    Update Bookmark / Snooze
                  </Button>
                </div>
              </section>

              <TeamCollabPanel
                entityType="cyber_incident"
                entityId={inc.id}
                itemTitle={`${inc.victim} — ${inc.title}`}
                linkUrl={`/cyber-incidents?id=${encodeURIComponent(inc.id)}`}
              />

              <div className="flex justify-end border-t border-slate-100 dark:border-zinc-800/70 pt-3">
                <Link
                  href={`/super-intelligence?q=${encodeURIComponent(`Review ${inc.victim} cyber incident evidence (incident ID ${inc.id}) and suggest positioning strictly within current MeshDefend boundaries`)}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                >
                  <Sparkles size={13} />
                  Open in Super Intelligence
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

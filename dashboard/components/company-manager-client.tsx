"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpenText,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FolderTree,
  Globe,
  LoaderCircle,
  Mail,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DEFAULT_COMPANY_PROFILE,
  EMPLOYMENT_TYPES,
  WORK_MODES,
  slugifyCompanyValue,
  type CompanyApplyMode,
  type CompanyDepartmentRow,
  type CompanyEmploymentType,
  type CompanyJobRow,
  type CompanyJobStatus,
  type CompanyMilestoneRow,
  type CompanyProfileRow,
  type CompanyWorkMode,
} from "@/lib/company";

type Props = {
  initialCanEdit: boolean;
  initialCanDelete: boolean;
  isPreview: boolean;
};

type ActiveTab = "jobs" | "departments" | "copy";
type StatusFilter = "all" | CompanyJobStatus;

type JobDraft = {
  id?: string;
  title: string;
  slug: string;
  department_id: string;
  location: string;
  work_mode: CompanyWorkMode;
  employment_type: CompanyEmploymentType;
  experience_range: string;
  compensation_text: string;
  summary: string;
  responsibilitiesText: string;
  requirementsText: string;
  niceToHaveText: string;
  apply_mode: CompanyApplyMode;
  apply_url: string;
  apply_email: string;
  application_deadline: string;
  is_featured: boolean;
  status: CompanyJobStatus;
  sort_order: number;
};

type DepartmentDraft = {
  id?: string;
  name: string;
  slug: string;
  description: string;
  is_active: boolean;
  show_when_empty: boolean;
  sort_order: number;
};

type MilestoneDraft = {
  id?: string;
  chapter_label: string;
  date_label: string;
  title: string;
  description: string;
  is_highlight: boolean;
  is_published: boolean;
  sort_order: number;
};

const EMPTY_JOB_DRAFT: JobDraft = {
  title: "",
  slug: "",
  department_id: "",
  location: "Bengaluru",
  work_mode: "on-site",
  employment_type: "Full-time",
  experience_range: "",
  compensation_text: "",
  summary: "",
  responsibilitiesText: "",
  requirementsText: "",
  niceToHaveText: "",
  apply_mode: "email",
  apply_url: "",
  apply_email: "careers@meshdefend.ai",
  application_deadline: "",
  is_featured: false,
  status: "active",
  sort_order: 40,
};

const EMPTY_DEPARTMENT_DRAFT: DepartmentDraft = {
  name: "",
  slug: "",
  description: "",
  is_active: true,
  show_when_empty: false,
  sort_order: 30,
};

const EMPTY_MILESTONE_DRAFT: MilestoneDraft = {
  chapter_label: "",
  date_label: "",
  title: "",
  description: "",
  is_highlight: false,
  is_published: true,
  sort_order: 60,
};

const STATUS_BADGE_VARIANT: Record<
  CompanyJobStatus,
  "success" | "warning" | "secondary" | "destructive"
> = {
  active: "success",
  paused: "warning",
  draft: "secondary",
  closed: "destructive",
};

const WORK_MODE_LABEL: Record<CompanyWorkMode, string> = {
  "on-site": "On-site",
  hybrid: "Hybrid",
  remote: "Remote",
};

function parseLinesToArray(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter(Boolean);
}

export function CompanyManagerClient({
  initialCanEdit,
  initialCanDelete,
  isPreview,
}: Props) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("jobs");
  const [loading, setLoading] = useState(true);
  const [canEdit, setCanEdit] = useState(initialCanEdit);
  const [canDelete, setCanDelete] = useState(initialCanDelete);
  const [previewMode, setPreviewMode] = useState(isPreview);

  const [profile, setProfile] = useState<CompanyProfileRow>({
    id: "default",
    ...DEFAULT_COMPANY_PROFILE,
    updated_at: "",
  });
  const [departments, setDepartments] = useState<CompanyDepartmentRow[]>([]);
  const [jobs, setJobs] = useState<CompanyJobRow[]>([]);
  const [milestones, setMilestones] = useState<CompanyMilestoneRow[]>([]);
  const [summary, setSummary] = useState({
    activeJobs: 0,
    inactiveJobs: 0,
    activeDepartments: 0,
    totalDepartments: 0,
    publishedMilestones: 0,
  });

  const [searchInput, setSearchInput] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [busyId, setBusyId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingJob, setSavingJob] = useState(false);
  const [savingDepartment, setSavingDepartment] = useState(false);
  const [savingMilestone, setSavingMilestone] = useState(false);
  const [deletingDepartment, setDeletingDepartment] = useState(false);

  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<string | null>(null);
  const [confirmDeleteDeptId, setConfirmDeleteDeptId] = useState<string | null>(null);
  const [confirmDeleteMilestoneId, setConfirmDeleteMilestoneId] = useState<string | null>(null);

  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [jobDraft, setJobDraft] = useState<JobDraft>(EMPTY_JOB_DRAFT);
  const [jobModalError, setJobModalError] = useState("");

  const [departmentModalOpen, setDepartmentModalOpen] = useState(false);
  const [departmentDraft, setDepartmentDraft] = useState<DepartmentDraft>(EMPTY_DEPARTMENT_DRAFT);
  const [departmentModalError, setDepartmentModalError] = useState("");

  const [reassignDeleteDept, setReassignDeleteDept] = useState<CompanyDepartmentRow | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string>("");
  const [reassignModalError, setReassignModalError] = useState("");

  const [milestoneModalOpen, setMilestoneModalOpen] = useState(false);
  const [milestoneDraft, setMilestoneDraft] = useState<MilestoneDraft>(EMPTY_MILESTONE_DRAFT);
  const [milestoneModalError, setMilestoneModalError] = useState("");

  const [paragraphsText, setParagraphsText] = useState(
    DEFAULT_COMPANY_PROFILE.story_paragraphs.join("\n\n"),
  );
  const [errorMsg, setErrorMsg] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const loadCompanyData = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/company", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not load company management data.");
        return;
      }
      if (json.profile) {
        setProfile(json.profile);
        setParagraphsText(
          Array.isArray(json.profile.story_paragraphs)
            ? json.profile.story_paragraphs.join("\n\n")
            : "",
        );
      }
      setDepartments(Array.isArray(json.departments) ? json.departments : []);
      setJobs(Array.isArray(json.jobs) ? json.jobs : []);
      setMilestones(Array.isArray(json.milestones) ? json.milestones : []);
      if (json.summary) {
        setSummary({
          activeJobs: Number(json.summary.activeJobs ?? 0),
          inactiveJobs: Number(json.summary.inactiveJobs ?? 0),
          activeDepartments: Number(json.summary.activeDepartments ?? json.summary.departments ?? 0),
          totalDepartments: Number(json.summary.totalDepartments ?? 0),
          publishedMilestones: Number(json.summary.publishedMilestones ?? 0),
        });
      }
      if (json.permissions) {
        setCanEdit(Boolean(json.permissions.canEdit));
        setCanDelete(Boolean(json.permissions.canDelete));
        setPreviewMode(Boolean(json.permissions.isPreview));
      }
    } catch {
      setErrorMsg("Unable to reach the GTM OS server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCompanyData();
  }, [loadCompanyData]);

  const filteredJobs = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== "all" && job.status !== statusFilter) return false;
      if (departmentFilter !== "all") {
        const matchesDept =
          job.department_id === departmentFilter ||
          job.department.toLowerCase() === departmentFilter.toLowerCase();
        if (!matchesDept) return false;
      }
      if (!q) return true;
      return (
        job.title.toLowerCase().includes(q) ||
        job.slug.toLowerCase().includes(q) ||
        job.department.toLowerCase().includes(q) ||
        job.location.toLowerCase().includes(q) ||
        job.experience_range.toLowerCase().includes(q) ||
        job.work_mode.toLowerCase().includes(q)
      );
    });
  }, [jobs, searchInput, departmentFilter, statusFilter]);

  function openCreateJobModal(prefillDepartmentId?: string) {
    const maxOrder = jobs.reduce((acc, j) => Math.max(acc, j.sort_order), 0);
    const defaultDept =
      departments.find((d) => d.id === prefillDepartmentId) ??
      departments.find((d) => d.is_active) ??
      departments[0];
    setJobDraft({
      ...EMPTY_JOB_DRAFT,
      department_id: defaultDept?.id ?? "",
      apply_email: profile.recruiting_email || "careers@meshdefend.ai",
      sort_order: maxOrder + 10,
    });
    setJobModalError("");
    setJobModalOpen(true);
  }

  function openEditJobModal(job: CompanyJobRow) {
    const matchedDeptId =
      job.department_id ??
      departments.find((d) => d.name.toLowerCase() === job.department.toLowerCase())?.id ??
      "";
    setJobDraft({
      id: job.id,
      title: job.title,
      slug: job.slug,
      department_id: matchedDeptId,
      location: job.location,
      work_mode: job.work_mode,
      employment_type: job.employment_type,
      experience_range: job.experience_range || "",
      compensation_text: job.compensation_text || "",
      summary: job.summary || "",
      responsibilitiesText: (job.responsibilities ?? []).join("\n"),
      requirementsText: (job.requirements ?? []).join("\n"),
      niceToHaveText: (job.nice_to_have ?? []).join("\n"),
      apply_mode: job.apply_mode || (job.apply_url ? "external_url" : "email"),
      apply_url: job.apply_url || "",
      apply_email: job.apply_email || profile.recruiting_email || "careers@meshdefend.ai",
      application_deadline: job.application_deadline || "",
      is_featured: Boolean(job.is_featured),
      status: job.status,
      sort_order: job.sort_order,
    });
    setJobModalError("");
    setJobModalOpen(true);
  }

  function openDuplicateJobModal(job: CompanyJobRow) {
    const maxOrder = jobs.reduce((acc, j) => Math.max(acc, j.sort_order), 0);
    const matchedDeptId =
      job.department_id ??
      departments.find((d) => d.name.toLowerCase() === job.department.toLowerCase())?.id ??
      "";
    setJobDraft({
      id: undefined,
      title: `${job.title} (Copy)`,
      slug: "",
      department_id: matchedDeptId,
      location: job.location,
      work_mode: job.work_mode,
      employment_type: job.employment_type,
      experience_range: job.experience_range || "",
      compensation_text: job.compensation_text || "",
      summary: job.summary || "",
      responsibilitiesText: (job.responsibilities ?? []).join("\n"),
      requirementsText: (job.requirements ?? []).join("\n"),
      niceToHaveText: (job.nice_to_have ?? []).join("\n"),
      apply_mode: job.apply_mode || (job.apply_url ? "external_url" : "email"),
      apply_url: job.apply_url || "",
      apply_email: job.apply_email || profile.recruiting_email || "careers@meshdefend.ai",
      application_deadline: job.application_deadline || "",
      is_featured: false,
      status: "draft",
      sort_order: maxOrder + 10,
    });
    setJobModalError("");
    setJobModalOpen(true);
  }

  async function handleSaveJob(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || savingJob) return;
    if (!jobDraft.department_id) {
      setJobModalError("Please select or create a department first.");
      return;
    }

    setSavingJob(true);
    setJobModalError("");
    setErrorMsg("");
    setNoticeMsg("");

    const selectedDept = departments.find((d) => d.id === jobDraft.department_id);
    const trimmedSlug = jobDraft.slug.trim();

    const payload: Record<string, unknown> = {
      ...(jobDraft.id ? { id: jobDraft.id } : {}),
      title: jobDraft.title.trim(),
      ...(trimmedSlug ? { slug: trimmedSlug } : {}),
      department_id: jobDraft.department_id,
      ...(selectedDept ? { department: selectedDept.name } : {}),
      location: jobDraft.location.trim(),
      work_mode: jobDraft.work_mode,
      employment_type: jobDraft.employment_type,
      experience_range: jobDraft.experience_range.trim(),
      compensation_text: jobDraft.compensation_text.trim(),
      summary: jobDraft.summary.trim(),
      responsibilities: parseLinesToArray(jobDraft.responsibilitiesText),
      requirements: parseLinesToArray(jobDraft.requirementsText),
      nice_to_have: parseLinesToArray(jobDraft.niceToHaveText),
      apply_mode: jobDraft.apply_mode,
      apply_url: jobDraft.apply_url.trim(),
      apply_email: jobDraft.apply_email.trim(),
      application_deadline: jobDraft.application_deadline.trim() || null,
      is_featured: jobDraft.is_featured,
      status: jobDraft.status,
      sort_order: jobDraft.sort_order,
    };

    try {
      const isEdit = Boolean(jobDraft.id);
      const res = await fetch("/api/company/jobs", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJobModalError(json?.error || "Could not save role.");
        return;
      }
      setJobModalOpen(false);
      setNoticeMsg(
        isEdit
          ? `Updated role "${jobDraft.title}".`
          : `Created role "${jobDraft.title}" (${jobDraft.status}).`,
      );
      await loadCompanyData();
    } catch {
      setJobModalError("Network error while saving role.");
    } finally {
      setSavingJob(false);
    }
  }

  async function handleQuickToggleJobStatus(job: CompanyJobRow) {
    if (!canEdit || busyId) return;
    const nextStatus: CompanyJobStatus = job.status === "active" ? "paused" : "active";
    setBusyId(job.id);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await fetch("/api/company/jobs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: job.id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not update job status.");
        return;
      }
      setNoticeMsg(
        nextStatus === "active"
          ? `"${job.title}" is now live on /company/careers.`
          : `"${job.title}" paused and hidden from /company/careers.`,
      );
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while updating status.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteJob(job: CompanyJobRow) {
    if (!canDelete || busyId) return;
    setBusyId(job.id);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await fetch(`/api/company/jobs?id=${encodeURIComponent(job.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not delete role.");
        return;
      }
      setConfirmDeleteJobId(null);
      setNoticeMsg(`Deleted role "${job.title}".`);
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while deleting role.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveJobOrder(jobId: string, direction: "up" | "down") {
    if (!canEdit || reordering) return;
    const visibleIdx = filteredJobs.findIndex((j) => j.id === jobId);
    if (visibleIdx < 0) return;
    const neighborIdx = direction === "up" ? visibleIdx - 1 : visibleIdx + 1;
    if (neighborIdx < 0 || neighborIdx >= filteredJobs.length) return;

    const neighborId = filteredJobs[neighborIdx].id;
    const fullFrom = jobs.findIndex((j) => j.id === jobId);
    const fullTo = jobs.findIndex((j) => j.id === neighborId);
    if (fullFrom < 0 || fullTo < 0) return;

    const reordered = [...jobs];
    const [moved] = reordered.splice(fullFrom, 1);
    reordered.splice(fullTo, 0, moved);

    const updates = reordered
      .map((item, idx) => ({ id: item.id, nextOrder: (idx + 1) * 10, prevOrder: item.sort_order }))
      .filter((u) => u.nextOrder !== u.prevOrder);

    if (updates.length === 0) return;

    setReordering(true);
    setErrorMsg("");
    try {
      const results = await Promise.all(
        updates.map((u) =>
          fetch("/api/company/jobs", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: u.id, sort_order: u.nextOrder }),
          }),
        ),
      );
      if (results.some((r) => !r.ok)) {
        setErrorMsg("Failed to persist new role order.");
      }
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while reordering roles.");
    } finally {
      setReordering(false);
    }
  }

  function openCreateDepartmentModal() {
    const maxOrder = departments.reduce((acc, d) => Math.max(acc, d.sort_order), 0);
    setDepartmentDraft({
      ...EMPTY_DEPARTMENT_DRAFT,
      sort_order: maxOrder + 10,
    });
    setDepartmentModalError("");
    setDepartmentModalOpen(true);
  }

  function openEditDepartmentModal(dept: CompanyDepartmentRow) {
    setDepartmentDraft({
      id: dept.id,
      name: dept.name,
      slug: dept.slug,
      description: dept.description || "",
      is_active: dept.is_active,
      show_when_empty: dept.show_when_empty,
      sort_order: dept.sort_order,
    });
    setDepartmentModalError("");
    setDepartmentModalOpen(true);
  }

  async function handleSaveDepartment(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || savingDepartment) return;
    setSavingDepartment(true);
    setDepartmentModalError("");
    setErrorMsg("");
    setNoticeMsg("");

    const trimmedSlug = departmentDraft.slug.trim();
    const payload: Record<string, unknown> = {
      ...(departmentDraft.id ? { id: departmentDraft.id } : {}),
      name: departmentDraft.name.trim(),
      ...(trimmedSlug ? { slug: trimmedSlug } : {}),
      description: departmentDraft.description.trim(),
      is_active: departmentDraft.is_active,
      show_when_empty: departmentDraft.show_when_empty,
      sort_order: departmentDraft.sort_order,
    };

    try {
      const isEdit = Boolean(departmentDraft.id);
      const res = await fetch("/api/company/departments", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDepartmentModalError(json?.error || "Could not save department.");
        return;
      }
      setDepartmentModalOpen(false);
      setNoticeMsg(
        isEdit
          ? `Updated department "${departmentDraft.name}".`
          : `Added department "${departmentDraft.name}".`,
      );
      await loadCompanyData();
    } catch {
      setDepartmentModalError("Network error while saving department.");
    } finally {
      setSavingDepartment(false);
    }
  }

  async function handleToggleDepartmentFlag(
    dept: CompanyDepartmentRow,
    field: "is_active" | "show_when_empty",
  ) {
    if (!canEdit || busyId) return;
    setBusyId(dept.id);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const nextVal = !dept[field];
      const res = await fetch("/api/company/departments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dept.id, [field]: nextVal }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not update department visibility.");
        return;
      }
      setNoticeMsg(
        field === "is_active"
          ? `${dept.name} is now ${nextVal ? "active on website" : "hidden from website"}.`
          : `${dept.name} will ${nextVal ? "stay visible even with 0 open roles" : "hide when empty"}.`,
      );
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while updating department.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveDepartmentOrder(deptId: string, direction: "up" | "down") {
    if (!canEdit || reordering) return;
    const idx = departments.findIndex((d) => d.id === deptId);
    if (idx < 0) return;
    const neighborIdx = direction === "up" ? idx - 1 : idx + 1;
    if (neighborIdx < 0 || neighborIdx >= departments.length) return;

    const reordered = [...departments];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(neighborIdx, 0, moved);

    const updates = reordered
      .map((item, pos) => ({ id: item.id, nextOrder: (pos + 1) * 10, prevOrder: item.sort_order }))
      .filter((u) => u.nextOrder !== u.prevOrder);

    if (updates.length === 0) return;

    setReordering(true);
    setErrorMsg("");
    try {
      const results = await Promise.all(
        updates.map((u) =>
          fetch("/api/company/departments", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: u.id, sort_order: u.nextOrder }),
          }),
        ),
      );
      if (results.some((r) => !r.ok)) {
        setErrorMsg("Failed to persist department tab order.");
      }
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while reordering departments.");
    } finally {
      setReordering(false);
    }
  }

  function handleRequestDeleteDepartment(dept: CompanyDepartmentRow) {
    if (!canDelete) return;
    if (dept.total_job_count > 0) {
      const fallbackTarget = departments.find((d) => d.id !== dept.id)?.id ?? "";
      setReassignDeleteDept(dept);
      setReassignTargetId(fallbackTarget);
      setReassignModalError("");
      return;
    }
    setConfirmDeleteDeptId(dept.id);
  }

  async function handleDeleteDepartment(dept: CompanyDepartmentRow, reassignToId?: string) {
    if (!canDelete || deletingDepartment || busyId) return;
    setDeletingDepartment(true);
    setBusyId(dept.id);
    setErrorMsg("");
    setReassignModalError("");
    setNoticeMsg("");
    try {
      const res = await fetch("/api/company/departments", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: dept.id,
          ...(reassignToId ? { reassignToDepartmentId: reassignToId } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (reassignDeleteDept) {
          setReassignModalError(json?.error || "Could not delete department.");
        } else {
          setErrorMsg(json?.error || "Could not delete department.");
        }
        return;
      }
      setConfirmDeleteDeptId(null);
      setReassignDeleteDept(null);
      const movedCount = Number(json.reassignedJobCount ?? 0);
      setNoticeMsg(
        movedCount > 0
          ? `Reassigned ${movedCount} role(s) and deleted department "${dept.name}".`
          : `Deleted department "${dept.name}".`,
      );
      if (departmentFilter === dept.id) {
        setDepartmentFilter("all");
      }
      await loadCompanyData();
    } catch {
      const msg = "Network error while deleting department.";
      if (reassignDeleteDept) setReassignModalError(msg);
      else setErrorMsg(msg);
    } finally {
      setDeletingDepartment(false);
      setBusyId(null);
    }
  }

  async function handleSaveProfile(section: "careers" | "story") {
    if (!canEdit || savingProfile) return;
    setSavingProfile(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const payload =
        section === "careers"
          ? {
              careers_heading: profile.careers_heading,
              careers_subtitle: profile.careers_subtitle,
              careers_empty_message: profile.careers_empty_message,
              linkedin_company_url: profile.linkedin_company_url,
              linkedin_jobs_url: profile.linkedin_jobs_url,
              recruiting_email: profile.recruiting_email,
              careers_note: profile.careers_note,
            }
          : {
              about_hero_title: profile.about_hero_title,
              about_hero_subtitle: profile.about_hero_subtitle,
              mission_text: profile.mission_text,
              vision_text: profile.vision_text,
              story_heading: profile.story_heading,
              story_lead: profile.story_lead,
              story_paragraphs: paragraphsText
                .split(/\n{2,}/)
                .map((p) => p.trim())
                .filter(Boolean),
              why_name_title: profile.why_name_title,
              why_name_body: profile.why_name_body,
            };

      const res = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not save settings.");
        return;
      }
      setNoticeMsg(
        section === "careers"
          ? "Saved Careers page configuration to MeshDefend public feed."
          : "Saved About Us story copy to MeshDefend public feed.",
      );
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while saving settings.");
    } finally {
      setSavingProfile(false);
    }
  }

  function openCreateMilestoneModal() {
    const maxOrder = milestones.reduce((acc, m) => Math.max(acc, m.sort_order), 0);
    setMilestoneDraft({
      ...EMPTY_MILESTONE_DRAFT,
      chapter_label: `Chapter ${String(milestones.length + 1).padStart(2, "0")}`,
      sort_order: maxOrder + 10,
    });
    setMilestoneModalError("");
    setMilestoneModalOpen(true);
  }

  function openEditMilestoneModal(item: CompanyMilestoneRow) {
    setMilestoneDraft({
      id: item.id,
      chapter_label: item.chapter_label,
      date_label: item.date_label,
      title: item.title,
      description: item.description,
      is_highlight: item.is_highlight,
      is_published: item.is_published,
      sort_order: item.sort_order,
    });
    setMilestoneModalError("");
    setMilestoneModalOpen(true);
  }

  async function handleSaveMilestone(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || savingMilestone) return;
    setSavingMilestone(true);
    setMilestoneModalError("");
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const isEdit = Boolean(milestoneDraft.id);
      const res = await fetch("/api/company/milestones", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(milestoneDraft),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMilestoneModalError(json?.error || "Could not save story chapter.");
        return;
      }
      setMilestoneModalOpen(false);
      setNoticeMsg(
        isEdit
          ? `Updated chapter "${milestoneDraft.title}".`
          : `Added chapter "${milestoneDraft.title}".`,
      );
      await loadCompanyData();
    } catch {
      setMilestoneModalError("Network error while saving chapter.");
    } finally {
      setSavingMilestone(false);
    }
  }

  async function handleToggleMilestonePublished(item: CompanyMilestoneRow) {
    if (!canEdit || busyId) return;
    setBusyId(item.id);
    setErrorMsg("");
    try {
      const res = await fetch("/api/company/milestones", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, is_published: !item.is_published }),
      });
      if (res.ok) {
        await loadCompanyData();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteMilestone(item: CompanyMilestoneRow) {
    if (!canDelete || busyId) return;
    setBusyId(item.id);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/company/milestones?id=${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not delete chapter.");
        return;
      }
      setConfirmDeleteMilestoneId(null);
      setNoticeMsg(`Deleted chapter "${item.title}".`);
      await loadCompanyData();
    } catch {
      setErrorMsg("Network error while deleting chapter.");
    } finally {
      setBusyId(null);
    }
  }

  const autoJobSlugPreview = useMemo(
    () => slugifyCompanyValue(jobDraft.title || "role", "role", 120),
    [jobDraft.title],
  );
  const autoDeptSlugPreview = useMemo(
    () => slugifyCompanyValue(departmentDraft.name || "department", "department", 80),
    [departmentDraft.name],
  );

  const otherDepartmentsForReassign = useMemo(
    () =>
      reassignDeleteDept
        ? departments.filter((d) => d.id !== reassignDeleteDept.id)
        : [],
    [departments, reassignDeleteDept],
  );

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 dark:border-zinc-800 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CreatePublishBackLink />
            <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300">
              <Building2 size={12} />
              Public Website CMS · meshdefend.ai
            </div>
          </div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Company &amp; Careers Manager
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
            Manage career departments, open roles, recruiting routing, and About Us story chapters synced live to meshdefend.ai.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadCompanyData()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
          <a
            href="/api/company/public"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-[12px] font-medium text-slate-700 dark:text-zinc-300 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-900"
          >
            <ExternalLink size={12} />
            Live JSON Feed
          </a>
          {canEdit && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={openCreateDepartmentModal}
              >
                <Plus size={13} />
                Add Department
              </Button>
              <Button
                size="sm"
                onClick={() => openCreateJobModal()}
                className="bg-slate-950 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                <Plus size={13} />
                Add Role
              </Button>
            </>
          )}
        </div>
      </div>

      {previewMode && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          Preview mode is read-only. Sign in with a workspace account to modify departments, roles, or company copy.
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-200/80 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Live Active Roles</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {summary.activeJobs}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Active Departments</div>
          <div className="mt-1 text-2xl font-semibold text-[#4F46E5] dark:text-indigo-300">
            {summary.activeDepartments}
            <span className="ml-1.5 text-xs font-normal text-slate-400 dark:text-zinc-500">
              / {summary.totalDepartments}
            </span>
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Paused / Draft / Closed</div>
          <div className="mt-1 text-2xl font-semibold text-slate-700 dark:text-zinc-300">
            {summary.inactiveJobs}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Published Story Chapters</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            {summary.publishedMilestones}
          </div>
        </Card>
      </div>

      {/* Mode Switcher */}
      <div className="inline-flex flex-wrap rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-1 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
        <button
          type="button"
          onClick={() => setActiveTab("jobs")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === "jobs"
              ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
              : "text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-zinc-100"
          }`}
        >
          <Briefcase size={13} />
          Open Positions ({jobs.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("departments")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === "departments"
              ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
              : "text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-zinc-100"
          }`}
        >
          <FolderTree size={13} />
          Departments &amp; Website Tabs ({departments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("copy")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
            activeTab === "copy"
              ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
              : "text-slate-600 dark:text-zinc-400 hover:text-slate-950 dark:hover:text-zinc-100"
          }`}
        >
          <BookOpenText size={13} />
          Website Copy &amp; Story
        </button>
      </div>

      {activeTab === "jobs" && (
        <div className="space-y-4">
          {/* Search + Status + Department Filters */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search title, slug, department, location..."
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-8 pr-3 text-xs text-slate-900 dark:text-zinc-100 shadow-[0_1px_2px_rgba(15,23,42,0.02)] placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>

              <div className="inline-flex flex-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                {(["all", "active", "paused", "draft", "closed"] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                      statusFilter === status
                        ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>

            {departments.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">Department:</span>
                <button
                  type="button"
                  onClick={() => setDepartmentFilter("all")}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                    departmentFilter === "all"
                      ? "border-indigo-200 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                      : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  All ({jobs.length})
                </button>
                {departments.map((dept) => (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => setDepartmentFilter(dept.id)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      departmentFilter === dept.id
                        ? "border-indigo-200 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                        : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:border-slate-300 dark:hover:border-zinc-700 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    {dept.name} ({dept.total_job_count})
                    {!dept.is_active ? " · Hidden" : ""}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Open Positions Table */}
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    <th className="px-4 py-3">Order</th>
                    <th className="px-4 py-3">Role &amp; Metadata</th>
                    <th className="px-4 py-3">Apply Target</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                        <span className="inline-flex items-center gap-2">
                          <LoaderCircle size={14} className="animate-spin text-[#4F46E5] dark:text-indigo-300" />
                          Loading positions...
                        </span>
                      </td>
                    </tr>
                  ) : filteredJobs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                        {jobs.length === 0
                          ? "No roles configured yet. Click \"Add Role\" to publish one."
                          : "No positions match your search or filter."}
                      </td>
                    </tr>
                  ) : (
                    filteredJobs.map((job, idx) => {
                      const isBusy = busyId === job.id;
                      const confirming = confirmDeleteJobId === job.id;
                      const isExpired = Boolean(
                        job.application_deadline && job.application_deadline < todayIso,
                      );
                      const deptObj = departments.find((d) => d.id === job.department_id);
                      const isDeptHidden = deptObj ? !deptObj.is_active : false;

                      return (
                        <tr
                          key={job.id}
                          className="border-b border-slate-200 dark:border-zinc-800 last:border-b-0 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                        >
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex items-center gap-1">
                              <span className="w-7 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                                {job.sort_order}
                              </span>
                              {canEdit && (
                                <div className="inline-flex flex-col">
                                  <button
                                    type="button"
                                    disabled={reordering || idx === 0}
                                    onClick={() => void handleMoveJobOrder(job.id, "up")}
                                    aria-label={`Move ${job.title} up`}
                                    className="rounded p-0.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 hover:text-slate-900 dark:hover:text-zinc-100 disabled:opacity-30"
                                  >
                                    <ArrowUp size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={reordering || idx === filteredJobs.length - 1}
                                    onClick={() => void handleMoveJobOrder(job.id, "down")}
                                    aria-label={`Move ${job.title} down`}
                                    className="rounded p-0.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 hover:text-slate-900 dark:hover:text-zinc-100 disabled:opacity-30"
                                  >
                                    <ArrowDown size={11} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-900 dark:text-zinc-100">{job.title}</span>
                              {job.is_featured && (
                                <Badge variant="warning" className="gap-1 text-[10px]">
                                  <Star size={10} />
                                  Featured
                                </Badge>
                              )}
                              {isExpired && (
                                <Badge variant="destructive" className="gap-1 text-[10px]">
                                  <CalendarClock size={10} />
                                  Expired ({job.application_deadline})
                                </Badge>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                              /{job.slug}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                                {job.department}
                                {isDeptHidden ? " (Tab Hidden)" : ""}
                              </span>
                              <span className="text-slate-500 dark:text-zinc-400">
                                {job.location} · {WORK_MODE_LABEL[job.work_mode]} ·{" "}
                                {job.employment_type}
                              </span>
                              {job.experience_range && (
                                <span className="rounded-full bg-[#EEF2FF] dark:bg-indigo-500/15 px-2 py-0.5 text-[#4F46E5] dark:text-indigo-300">
                                  {job.experience_range}
                                </span>
                              )}
                              {job.compensation_text && (
                                <span className="rounded bg-emerald-50 dark:bg-emerald-500/12 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">
                                  {job.compensation_text}
                                </span>
                              )}
                              {job.application_deadline && !isExpired && (
                                <span className="text-slate-500 dark:text-zinc-400">
                                  · Closes {job.application_deadline}
                                </span>
                              )}
                            </div>
                            {job.summary && (
                              <div className="mt-1 line-clamp-1 max-w-lg text-[11px] text-slate-500 dark:text-zinc-400">
                                {job.summary}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            {job.apply_mode === "external_url" && job.apply_url ? (
                              <a
                                href={job.apply_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25"
                              >
                                <Globe size={11} />
                                External URL
                                <ExternalLink size={10} />
                              </a>
                            ) : (
                              <div className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 py-0.5 text-[11px] text-slate-700 dark:text-zinc-300">
                                <Mail size={11} className="text-slate-500 dark:text-zinc-400" />
                                <span className="max-w-[160px] truncate">{job.apply_email}</span>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <Badge variant={STATUS_BADGE_VARIANT[job.status]} className="capitalize">
                              {job.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 text-right align-top">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              {canEdit && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => void handleQuickToggleJobStatus(job)}
                                    title={job.status === "active" ? "Pause role" : "Publish live"}
                                  >
                                    {job.status === "active" ? (
                                      <>
                                        <PauseCircle size={11} />
                                        Pause
                                      </>
                                    ) : (
                                      <>
                                        <PlayCircle size={11} />
                                        Publish
                                      </>
                                    )}
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => openEditJobModal(job)}
                                  >
                                    <Pencil size={11} />
                                    Edit
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => openDuplicateJobModal(job)}
                                    title="Duplicate role"
                                  >
                                    <Copy size={11} />
                                    Duplicate
                                  </Button>
                                </>
                              )}
                              {canDelete && !confirming && (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteJobId(job.id)}
                                  className="text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300"
                                  aria-label={`Delete ${job.title}`}
                                >
                                  <Trash2 size={12} />
                                </Button>
                              )}
                              {canDelete && confirming && (
                                <div className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-1.5 py-0.5">
                                  <span className="text-[11px] font-medium text-red-700 dark:text-rose-300">
                                    Delete?
                                  </span>
                                  <Button
                                    variant="destructive"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => void handleDeleteJob(job)}
                                  >
                                    {isBusy ? (
                                      <LoaderCircle size={11} className="animate-spin" />
                                    ) : (
                                      "Yes"
                                    )}
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteJobId(null)}
                                  >
                                    No
                                  </Button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {activeTab === "departments" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-3 text-xs text-slate-600 dark:text-zinc-400">
            <div>
              <span className="font-semibold text-slate-900 dark:text-zinc-100">Website Filter Tab Order: </span>
              Active departments below appear as live filter tabs (
              <span className="font-mono text-slate-800 dark:text-zinc-200">All | Engineering | Go-To-Market | ...</span>
              ) on <span className="font-mono text-slate-800 dark:text-zinc-200">meshdefend.ai/company/careers</span>.
            </div>
            {canEdit && (
              <Button size="xs" onClick={openCreateDepartmentModal}>
                <Plus size={12} />
                Add Department
              </Button>
            )}
          </div>

          <Card className="overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    <th className="px-3 py-2.5">Tab Order</th>
                    <th className="px-3 py-2.5">Department &amp; Slug</th>
                    <th className="px-3 py-2.5">Linked Roles</th>
                    <th className="px-3 py-2.5">Website Status</th>
                    <th className="px-3 py-2.5">Empty Behavior</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                        <span className="inline-flex items-center gap-2">
                          <LoaderCircle size={14} className="animate-spin text-[#4F46E5] dark:text-indigo-300" />
                          Loading departments...
                        </span>
                      </td>
                    </tr>
                  ) : departments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                        No departments configured yet. Click &quot;Add Department&quot; to create one.
                      </td>
                    </tr>
                  ) : (
                    departments.map((dept, idx) => {
                      const isBusy = busyId === dept.id;
                      const confirming = confirmDeleteDeptId === dept.id;
                      return (
                        <tr
                          key={dept.id}
                          className="border-b border-slate-200 dark:border-zinc-800 last:border-b-0 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                        >
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1">
                              <span className="w-7 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                                {dept.sort_order}
                              </span>
                              {canEdit && (
                                <div className="inline-flex flex-col">
                                  <button
                                    type="button"
                                    disabled={reordering || idx === 0}
                                    onClick={() => void handleMoveDepartmentOrder(dept.id, "up")}
                                    aria-label={`Move ${dept.name} up`}
                                    className="rounded p-0.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 hover:text-slate-900 dark:hover:text-zinc-100 disabled:opacity-30"
                                  >
                                    <ArrowUp size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={reordering || idx === departments.length - 1}
                                    onClick={() => void handleMoveDepartmentOrder(dept.id, "down")}
                                    aria-label={`Move ${dept.name} down`}
                                    className="rounded p-0.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-200/70 dark:hover:bg-zinc-700/70 hover:text-slate-900 dark:hover:text-zinc-100 disabled:opacity-30"
                                  >
                                    <ArrowDown size={11} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-slate-900 dark:text-zinc-100">{dept.name}</div>
                            <div className="font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                              slug: {dept.slug}
                            </div>
                            {dept.description && (
                              <div className="mt-0.5 line-clamp-1 max-w-md text-[11px] text-slate-500 dark:text-zinc-400">
                                {dept.description}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={dept.active_job_count > 0 ? "success" : "secondary"}>
                                {dept.active_job_count} active
                              </Badge>
                              <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                                / {dept.total_job_count} total
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              disabled={!canEdit || isBusy}
                              onClick={() => void handleToggleDepartmentFlag(dept, "is_active")}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                dept.is_active
                                  ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                                  : "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700"
                              } disabled:cursor-not-allowed disabled:opacity-60`}
                            >
                              {dept.is_active ? <Eye size={11} /> : <EyeOff size={11} />}
                              {dept.is_active ? "Active on Website" : "Hidden"}
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              disabled={!canEdit || isBusy}
                              onClick={() =>
                                void handleToggleDepartmentFlag(dept, "show_when_empty")
                              }
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                                dept.show_when_empty
                                  ? "border-indigo-200/80 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-100/70"
                                  : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                              } disabled:cursor-not-allowed disabled:opacity-60`}
                            >
                              {dept.show_when_empty ? "Show When 0 Jobs" : "Hide When Empty"}
                            </button>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canEdit && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setActiveTab("jobs");
                                      openCreateJobModal(dept.id);
                                    }}
                                  >
                                    <Plus size={11} />
                                    Add Role
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => openEditDepartmentModal(dept)}
                                  >
                                    <Pencil size={11} />
                                    Edit / Rename
                                  </Button>
                                </>
                              )}
                              {canDelete && !confirming && (
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => handleRequestDeleteDepartment(dept)}
                                  className="text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300"
                                  aria-label={`Delete ${dept.name}`}
                                >
                                  <Trash2 size={12} />
                                </Button>
                              )}
                              {canDelete && confirming && (
                                <div className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-1.5 py-0.5">
                                  <span className="text-[11px] font-medium text-red-700 dark:text-rose-300">
                                    Delete?
                                  </span>
                                  <Button
                                    variant="destructive"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => void handleDeleteDepartment(dept)}
                                  >
                                    Yes
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteDeptId(null)}
                                  >
                                    No
                                  </Button>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {activeTab === "copy" && (
        <div className="space-y-5">
          {/* Careers Page Settings */}
          <Card className="p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Careers Page Copy &amp; Recruiting Routing
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Synced directly to meshdefend.ai/company/careers.
                </p>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  onClick={() => void handleSaveProfile("careers")}
                  disabled={savingProfile}
                >
                  {savingProfile ? (
                    <LoaderCircle size={13} className="animate-spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  Save Careers Settings
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Careers Hero Headline
                </label>
                <input
                  type="text"
                  value={profile.careers_heading}
                  onChange={(e) => setProfile({ ...profile, careers_heading: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Default Recruiting Email
                </label>
                <input
                  type="email"
                  value={profile.recruiting_email}
                  onChange={(e) => setProfile({ ...profile, recruiting_email: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Careers Hero Subtitle
                </label>
                <textarea
                  rows={2}
                  value={profile.careers_subtitle}
                  onChange={(e) => setProfile({ ...profile, careers_subtitle: e.target.value })}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  LinkedIn Jobs URL
                </label>
                <input
                  type="url"
                  value={profile.linkedin_jobs_url}
                  onChange={(e) => setProfile({ ...profile, linkedin_jobs_url: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Footer Recruiting Note
                </label>
                <input
                  type="text"
                  value={profile.careers_note}
                  onChange={(e) => setProfile({ ...profile, careers_note: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Empty Listings Message
                </label>
                <input
                  type="text"
                  value={profile.careers_empty_message}
                  onChange={(e) =>
                    setProfile({ ...profile, careers_empty_message: e.target.value })
                  }
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
            </div>
          </Card>

          {/* Story Chapters Table */}
          <Card className="overflow-hidden shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  About Us Journey Chapters (&quot;Our journey&quot;)
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Ordered timeline chapters shown in the storytelling scroll on /company/About-Us.
                </p>
              </div>
              {canEdit && (
                <Button size="xs" onClick={openCreateMilestoneModal}>
                  <Plus size={12} />
                  Add Chapter
                </Button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    <th className="px-3 py-2.5">Order</th>
                    <th className="px-3 py-2.5">Era / Date</th>
                    <th className="px-3 py-2.5">Chapter Title</th>
                    <th className="px-3 py-2.5">Visibility</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {milestones.map((item) => {
                    const isBusy = busyId === item.id;
                    const confirming = confirmDeleteMilestoneId === item.id;
                    return (
                      <tr
                        key={item.id}
                        className="border-b border-slate-200 dark:border-zinc-800 last:border-b-0 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                      >
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                          {item.sort_order}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#4F46E5] dark:text-indigo-300">
                          {item.date_label}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-zinc-100">
                            <span>{item.title}</span>
                            {item.is_highlight && (
                              <Badge variant="warning" className="gap-1 text-[10px]">
                                <Sparkles size={10} />
                                Current
                              </Badge>
                            )}
                          </div>
                          <div className="mt-0.5 line-clamp-1 max-w-md text-[11px] text-slate-500 dark:text-zinc-400">
                            {item.description}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge variant={item.is_published ? "success" : "secondary"}>
                            {item.is_published ? "Published" : "Hidden"}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {canEdit && (
                              <>
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleMilestonePublished(item)}
                                >
                                  {item.is_published ? <EyeOff size={11} /> : <Eye size={11} />}
                                  {item.is_published ? "Hide" : "Publish"}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => openEditMilestoneModal(item)}
                                >
                                  <Pencil size={11} />
                                  Edit
                                </Button>
                              </>
                            )}
                            {canDelete && !confirming && (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteMilestoneId(item.id)}
                                className="text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300"
                              >
                                <Trash2 size={12} />
                              </Button>
                            )}
                            {canDelete && confirming && (
                              <div className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-1.5 py-0.5">
                                <Button
                                  variant="destructive"
                                  size="xs"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteMilestone(item)}
                                >
                                  Yes
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => setConfirmDeleteMilestoneId(null)}
                                >
                                  No
                                </Button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Narrative Copy Form */}
          <Card className="p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  About Us Narrative, Mission &amp; Vision
                </h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Editorial storytelling copy displayed on /company/About-Us.
                </p>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  onClick={() => void handleSaveProfile("story")}
                  disabled={savingProfile}
                >
                  {savingProfile ? (
                    <LoaderCircle size={13} className="animate-spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  Save Company Story
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Prologue Headline
                </label>
                <input
                  type="text"
                  value={profile.about_hero_title}
                  onChange={(e) => setProfile({ ...profile, about_hero_title: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Origin Story Heading
                </label>
                <input
                  type="text"
                  value={profile.story_heading}
                  onChange={(e) => setProfile({ ...profile, story_heading: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Prologue Subtitle
                </label>
                <textarea
                  rows={2}
                  value={profile.about_hero_subtitle}
                  onChange={(e) =>
                    setProfile({ ...profile, about_hero_subtitle: e.target.value })
                  }
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">Our Mission</label>
                <textarea
                  rows={2}
                  value={profile.mission_text}
                  onChange={(e) => setProfile({ ...profile, mission_text: e.target.value })}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">Our Vision</label>
                <textarea
                  rows={2}
                  value={profile.vision_text}
                  onChange={(e) => setProfile({ ...profile, vision_text: e.target.value })}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Origin Story Lead Line
                </label>
                <textarea
                  rows={2}
                  value={profile.story_lead}
                  onChange={(e) => setProfile({ ...profile, story_lead: e.target.value })}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Story Paragraphs (separate paragraphs with a blank line)
                </label>
                <textarea
                  rows={5}
                  value={paragraphsText}
                  onChange={(e) => setParagraphsText(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Name Origin Title
                </label>
                <input
                  type="text"
                  value={profile.why_name_title}
                  onChange={(e) => setProfile({ ...profile, why_name_title: e.target.value })}
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  LinkedIn Company URL
                </label>
                <input
                  type="url"
                  value={profile.linkedin_company_url}
                  onChange={(e) =>
                    setProfile({ ...profile, linkedin_company_url: e.target.value })
                  }
                  disabled={!canEdit}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Why the Name MeshDefend? Body
                </label>
                <textarea
                  rows={2}
                  value={profile.why_name_body}
                  onChange={(e) => setProfile({ ...profile, why_name_body: e.target.value })}
                  disabled={!canEdit}
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Create/Edit Role Dialog (4 Structured Groups) */}
      {jobModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/70 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 dark:border-zinc-800 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {jobDraft.id ? "Edit Open Position" : "Add Open Position"}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Configure role basics, work setup, optional JD bullets, and application routing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJobModalOpen(false)}
                className="grid size-7 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
              >
                <X size={15} />
              </button>
            </div>

            <form
              className="flex min-h-0 flex-1 flex-col"
              onSubmit={(e) => void handleSaveJob(e)}
            >
              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
                {jobModalError && (
                  <div
                    role="alert"
                    className="rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-700 dark:text-rose-300"
                  >
                    {jobModalError}
                  </div>
                )}

                {/* Group 1: Role Basics */}
                <section className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    1. Role Basics
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Role Title *
                      </label>
                      <input
                        type="text"
                        required
                        value={jobDraft.title}
                        onChange={(e) => setJobDraft({ ...jobDraft, title: e.target.value })}
                        placeholder="e.g., Staff AI Systems Engineer"
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        URL Slug
                      </label>
                      <input
                        type="text"
                        value={jobDraft.slug}
                        onChange={(e) => setJobDraft({ ...jobDraft, slug: e.target.value })}
                        placeholder={autoJobSlugPreview}
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 font-mono text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                      {!jobDraft.slug.trim() && (
                        <p className="mt-1 text-[10.5px] text-slate-400 dark:text-zinc-500">
                          Auto-generated: /{autoJobSlugPreview}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Managed Department *
                      </label>
                      <select
                        required
                        value={jobDraft.department_id}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, department_id: e.target.value })
                        }
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      >
                        <option value="" disabled>
                          Select a department...
                        </option>
                        {departments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {dept.name}
                            {!dept.is_active ? " (Hidden on website)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Sort Order
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={99999}
                        value={jobDraft.sort_order}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, sort_order: Number(e.target.value) || 0 })
                        }
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={jobDraft.is_featured}
                      onChange={(e) =>
                        setJobDraft({ ...jobDraft, is_featured: e.target.checked })
                      }
                    />
                    <span className="font-medium">Feature this role</span>
                    <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                      (Pinned ahead of standard openings on the website)
                    </span>
                  </label>
                </section>

                {/* Group 2: Work Setup & Level */}
                <section className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    2. Work Setup &amp; Compensation
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Location *
                      </label>
                      <input
                        type="text"
                        required
                        value={jobDraft.location}
                        onChange={(e) => setJobDraft({ ...jobDraft, location: e.target.value })}
                        placeholder="Bengaluru / Remote (US)"
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Work Mode *
                      </label>
                      <select
                        value={jobDraft.work_mode}
                        onChange={(e) =>
                          setJobDraft({
                            ...jobDraft,
                            work_mode: e.target.value as CompanyWorkMode,
                          })
                        }
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      >
                        {WORK_MODES.map((mode) => (
                          <option key={mode} value={mode}>
                            {WORK_MODE_LABEL[mode]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Employment Type *
                      </label>
                      <select
                        value={jobDraft.employment_type}
                        onChange={(e) =>
                          setJobDraft({
                            ...jobDraft,
                            employment_type: e.target.value as CompanyEmploymentType,
                          })
                        }
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      >
                        {EMPLOYMENT_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Experience Range (optional)
                      </label>
                      <input
                        type="text"
                        value={jobDraft.experience_range}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, experience_range: e.target.value })
                        }
                        placeholder="e.g., 3–6 years"
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Compensation Range (optional)
                      </label>
                      <input
                        type="text"
                        value={jobDraft.compensation_text}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, compensation_text: e.target.value })
                        }
                        placeholder="e.g., Competitive + equity"
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                  </div>
                </section>

                {/* Group 3: Role Content */}
                <section className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                      3. Role Content (Optional)
                    </div>
                    <span className="text-[10.5px] text-slate-400 dark:text-zinc-500">
                      Leave blank for clean title-only listing
                    </span>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Short Role Summary
                    </label>
                    <textarea
                      rows={2}
                      value={jobDraft.summary}
                      onChange={(e) => setJobDraft({ ...jobDraft, summary: e.target.value })}
                      placeholder="Concise overview of scope and mission..."
                      className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Responsibilities <span className="font-normal text-slate-400 dark:text-zinc-500">(1/line)</span>
                      </label>
                      <textarea
                        rows={4}
                        value={jobDraft.responsibilitiesText}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, responsibilitiesText: e.target.value })
                        }
                        placeholder={"Design Agent Mesh orchestration\nPartner with enterprise CISOs"}
                        className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 text-xs leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Requirements <span className="font-normal text-slate-400 dark:text-zinc-500">(1/line)</span>
                      </label>
                      <textarea
                        rows={4}
                        value={jobDraft.requirementsText}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, requirementsText: e.target.value })
                        }
                        placeholder={"4+ years distributed systems\nStrong TypeScript or Python"}
                        className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 text-xs leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Nice-to-Have <span className="font-normal text-slate-400 dark:text-zinc-500">(1/line)</span>
                      </label>
                      <textarea
                        rows={4}
                        value={jobDraft.niceToHaveText}
                        onChange={(e) =>
                          setJobDraft({ ...jobDraft, niceToHaveText: e.target.value })
                        }
                        placeholder={"Backup/DR or SIEM background\nLLM eval experience"}
                        className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 text-xs leading-relaxed focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                  </div>
                </section>

                {/* Group 4: Application & Publishing */}
                <section className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    4. Application &amp; Publishing
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Publishing Status
                      </label>
                      <select
                        value={jobDraft.status}
                        onChange={(e) =>
                          setJobDraft({
                            ...jobDraft,
                            status: e.target.value as CompanyJobStatus,
                          })
                        }
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      >
                        <option value="active">Active (live on website)</option>
                        <option value="paused">Paused (hidden)</option>
                        <option value="draft">Draft (internal only)</option>
                        <option value="closed">Closed (archived)</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        Application Deadline (optional)
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="date"
                          value={jobDraft.application_deadline}
                          onChange={(e) =>
                            setJobDraft({ ...jobDraft, application_deadline: e.target.value })
                          }
                          className="h-9 flex-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                        />
                        {jobDraft.application_deadline && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setJobDraft({ ...jobDraft, application_deadline: "" })
                            }
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Apply Mode
                    </label>
                    <div className="inline-flex rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-0.5">
                      <button
                        type="button"
                        onClick={() => setJobDraft({ ...jobDraft, apply_mode: "email" })}
                        className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors ${
                          jobDraft.apply_mode === "email"
                            ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        }`}
                      >
                        <Mail size={12} />
                        Recruiting Email
                      </button>
                      <button
                        type="button"
                        onClick={() => setJobDraft({ ...jobDraft, apply_mode: "external_url" })}
                        className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium transition-colors ${
                          jobDraft.apply_mode === "external_url"
                            ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        }`}
                      >
                        <Globe size={12} />
                        External ATS / LinkedIn URL
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        External Apply URL{" "}
                        {jobDraft.apply_mode === "external_url" ? "*" : "(optional)"}
                      </label>
                      <input
                        type="url"
                        required={jobDraft.apply_mode === "external_url"}
                        value={jobDraft.apply_url}
                        onChange={(e) => setJobDraft({ ...jobDraft, apply_url: e.target.value })}
                        placeholder="https://www.linkedin.com/jobs/..."
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                        {jobDraft.apply_mode === "email"
                          ? "Recruiting Email *"
                          : "Fallback Recruiting Email"}
                      </label>
                      <input
                        type="email"
                        required={jobDraft.apply_mode === "email"}
                        value={jobDraft.apply_email}
                        onChange={(e) => setJobDraft({ ...jobDraft, apply_email: e.target.value })}
                        placeholder="careers@meshdefend.ai"
                        className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                      />
                    </div>
                  </div>
                </section>
              </div>

              <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-3">
                <Button variant="outline" size="sm" onClick={() => setJobModalOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingJob}
                  className="bg-slate-950 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                >
                  {savingJob && <LoaderCircle size={13} className="animate-spin" />}
                  {jobDraft.id ? "Save Changes" : "Create Position"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create/Edit Department Modal */}
      {departmentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {departmentDraft.id ? "Edit / Rename Department" : "Add Department"}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Controls career category filter tabs on meshdefend.ai/company/careers.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDepartmentModalOpen(false)}
                className="grid size-7 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
              >
                <X size={15} />
              </button>
            </div>

            <form className="mt-4 space-y-3" onSubmit={(e) => void handleSaveDepartment(e)}>
              {departmentModalError && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-700 dark:text-rose-300"
                >
                  {departmentModalError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Department Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={departmentDraft.name}
                    onChange={(e) =>
                      setDepartmentDraft({ ...departmentDraft, name: e.target.value })
                    }
                    placeholder="e.g., Security Research"
                    className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                  {departmentDraft.id && (
                    <p className="mt-1 text-[10.5px] text-slate-400 dark:text-zinc-500">
                      Renaming automatically updates linked roles.
                    </p>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">URL Slug</label>
                  <input
                    type="text"
                    value={departmentDraft.slug}
                    onChange={(e) =>
                      setDepartmentDraft({ ...departmentDraft, slug: e.target.value })
                    }
                    placeholder={autoDeptSlugPreview}
                    className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 font-mono text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  value={departmentDraft.description}
                  onChange={(e) =>
                    setDepartmentDraft({ ...departmentDraft, description: e.target.value })
                  }
                  placeholder="Optional internal or public department subtitle..."
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={departmentDraft.is_active}
                    onChange={(e) =>
                      setDepartmentDraft({ ...departmentDraft, is_active: e.target.checked })
                    }
                  />
                  Active on Website
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={departmentDraft.show_when_empty}
                    onChange={(e) =>
                      setDepartmentDraft({
                        ...departmentDraft,
                        show_when_empty: e.target.checked,
                      })
                    }
                  />
                  Show When 0 Jobs
                </label>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Tab Order
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={99999}
                    value={departmentDraft.sort_order}
                    onChange={(e) =>
                      setDepartmentDraft({
                        ...departmentDraft,
                        sort_order: Number(e.target.value) || 0,
                      })
                    }
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDepartmentModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={savingDepartment}
                  className="bg-slate-950 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                >
                  {savingDepartment && <LoaderCircle size={13} className="animate-spin" />}
                  {departmentDraft.id ? "Save Department" : "Create Department"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reassign & Delete Guard Modal */}
      {reassignDeleteDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <div className="flex items-center gap-2">
                <div className="grid size-8 place-items-center rounded-lg bg-amber-50 dark:bg-amber-500/12 text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    Reassign Roles Before Deleting
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    &quot;{reassignDeleteDept.name}&quot; currently has{" "}
                    {reassignDeleteDept.total_job_count} linked role(s).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReassignDeleteDept(null)}
                className="grid size-7 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
              >
                <X size={15} />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-600 dark:text-zinc-400">
              {reassignModalError && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-700 dark:text-rose-300"
                >
                  {reassignModalError}
                </div>
              )}

              {otherDepartmentsForReassign.length > 0 ? (
                <>
                  <p>
                    Choose another department to move those roles to, or cancel to edit/delete
                    them individually first.
                  </p>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Move Linked Roles To
                    </label>
                    <select
                      value={reassignTargetId}
                      onChange={(e) => setReassignTargetId(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                    >
                      {otherDepartmentsForReassign.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <p className="text-amber-800 dark:text-amber-300">
                  Create another department or delete/reassign the attached roles first before
                  removing the last department.
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setReassignDeleteDept(null)}
                >
                  Cancel
                </Button>
                {otherDepartmentsForReassign.length > 0 && (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={deletingDepartment || !reassignTargetId}
                    onClick={() =>
                      void handleDeleteDepartment(reassignDeleteDept, reassignTargetId)
                    }
                  >
                    {deletingDepartment && <LoaderCircle size={13} className="animate-spin" />}
                    Reassign &amp; Delete
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Story Chapter Modal */}
      {milestoneModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {milestoneDraft.id ? "Edit Story Chapter" : "Add Story Chapter"}
              </h2>
              <button
                type="button"
                onClick={() => setMilestoneModalOpen(false)}
                className="grid size-7 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
              >
                <X size={15} />
              </button>
            </div>

            <form className="mt-4 space-y-3" onSubmit={(e) => void handleSaveMilestone(e)}>
              {milestoneModalError && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-700 dark:text-rose-300"
                >
                  {milestoneModalError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Chapter Stamp
                  </label>
                  <input
                    type="text"
                    value={milestoneDraft.chapter_label}
                    onChange={(e) =>
                      setMilestoneDraft({ ...milestoneDraft, chapter_label: e.target.value })
                    }
                    placeholder="Chapter 06"
                    className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Era / Date Label
                  </label>
                  <input
                    type="text"
                    required
                    value={milestoneDraft.date_label}
                    onChange={(e) =>
                      setMilestoneDraft({ ...milestoneDraft, date_label: e.target.value })
                    }
                    placeholder="Late 2026"
                    className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Chapter Title
                </label>
                <input
                  type="text"
                  required
                  value={milestoneDraft.title}
                  onChange={(e) =>
                    setMilestoneDraft({ ...milestoneDraft, title: e.target.value })
                  }
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Narrative Summary
                </label>
                <textarea
                  rows={3}
                  required
                  value={milestoneDraft.description}
                  onChange={(e) =>
                    setMilestoneDraft({ ...milestoneDraft, description: e.target.value })
                  }
                  className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={milestoneDraft.is_highlight}
                    onChange={(e) =>
                      setMilestoneDraft({ ...milestoneDraft, is_highlight: e.target.checked })
                    }
                  />
                  Highlight (Current)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={milestoneDraft.is_published}
                    onChange={(e) =>
                      setMilestoneDraft({ ...milestoneDraft, is_published: e.target.checked })
                    }
                  />
                  Published
                </label>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Sort Order
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={99999}
                    value={milestoneDraft.sort_order}
                    onChange={(e) =>
                      setMilestoneDraft({
                        ...milestoneDraft,
                        sort_order: Number(e.target.value) || 0,
                      })
                    }
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-2.5 text-xs focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setMilestoneModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={savingMilestone}>
                  {savingMilestone && <LoaderCircle size={13} className="animate-spin" />}
                  {milestoneDraft.id ? "Save Chapter" : "Add Chapter"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import { Suspense, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Layers,
  LoaderCircle,
  LogOut,
  Menu,
  Radar,
  Radio,
  Newspaper,
  Settings2,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { GlobalMeshDefendPet } from "@/components/meshdefend-ai-pet";
import { WorkspacePetProvider, useWorkspacePetOptional } from "@/components/workspace-pet-context";
import { NotificationBell } from "@/components/notification-bell";
import { ThemeToggle } from "@/components/theme-provider";
import type { LucideIcon } from "lucide-react";
import type { AppRole, CurrentUser } from "@/lib/types";

export type DashboardView = "social" | "blogs";

type ShellContextValue = {
  view: DashboardView;
  setView: (view: DashboardView) => void;
  user: CurrentUser | null;
  setUser: (user: CurrentUser) => void;
};

const ShellContext = createContext<ShellContextValue | null>(null);

export function useAppShell() {
  const value = useContext(ShellContext);
  if (!value) throw new Error("useAppShell must be used inside AppShell.");
  return value;
}

export type NavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  href: string;
  match: (pathname: string) => boolean;
  requiresRole?: AppRole;
};

const navSections: Array<{ id: string; label?: string; items: NavItem[] }> = [
  {
    id: "main",
    items: [
      {
        id: "super-intel",
        label: "Ask AI",
        icon: Sparkles,
        href: "/super-intelligence",
        match: (p) => p.startsWith("/super-intelligence"),
      },
      {
        id: "social",
        label: "Social Signals",
        icon: Radio,
        href: "/social-intelligence",
        match: (p) =>
          p === "/" ||
          p === "/social-intelligence" ||
          p.startsWith("/social-intelligence/people-tracker") ||
          p.startsWith("/people-tracker"),
      },
      {
        id: "blogs",
        label: "Web Intel",
        icon: Newspaper,
        href: "/blog-intelligence",
        match: (p) => p === "/blog-intelligence",
      },
      {
        id: "cyber-incidents",
        label: "Incidents",
        icon: ShieldAlert,
        href: "/cyber-incidents",
        match: (p) => p.startsWith("/cyber-incidents"),
      },
      {
        id: "rfp-radar",
        label: "RFP Radar",
        icon: Radar,
        href: "/rfp-radar",
        match: (p) => p.startsWith("/rfp-radar"),
      },
      {
        id: "hiring-radar",
        label: "Hiring Radar",
        icon: BriefcaseBusiness,
        href: "/hiring-radar",
        match: (p) => p.startsWith("/hiring-radar"),
      },
      {
        id: "create-publish",
        label: "Studio",
        icon: Layers,
        href: "/create-publish",
        match: (p) =>
          p.startsWith("/create-publish") ||
          p.startsWith("/social-intelligence/tools") ||
          p.startsWith("/social-intelligence/create-post") ||
          p.startsWith("/founder-hub") ||
          p.startsWith("/blog-intelligence/create-blog") ||
          p.startsWith("/blog-intelligence/create-newsletter") ||
          p.startsWith("/writing-knowledge") ||
          p.startsWith("/subscribers") ||
          p.startsWith("/company") ||
          p.startsWith("/newsroom") ||
          p.startsWith("/podcast"),
      },
      {
        id: "teams-personal",
        label: "Teams & Personal",
        icon: Users,
        href: "/teams",
        match: (p) =>
          p.startsWith("/teams") ||
          p.startsWith("/collections") ||
          p.startsWith("/team/analytics") ||
          p.startsWith("/activity") ||
          p === "/team" ||
          p.startsWith("/personal"),
      },
    ],
  },
];

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "MD"
  );
}

function AppShellInner({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const router = useRouter();
  const petCtx = useWorkspacePetOptional();
  const [view, setView] = useState<DashboardView>("social");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [brandName, setBrandName] = useState("MeshDefend");
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profileDepartment, setProfileDepartment] = useState("GTM / Sales");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");
  const prefetchedRef = useRef<Set<string>>(new Set());
  const brandLoadedRef = useRef(false);
  const userLoadedRef = useRef(false);
  const prevPathnameRef = useRef(pathname);
  const context = { view, setView, user, setUser };

  function openProfileModal() {
    setProfileName(user?.name ?? "");
    setProfileDepartment(user?.department ?? "GTM / Sales");
    setCurrentPassword("");
    setNewPassword("");
    setProfileMsg("");
    setProfileErr("");
    setProfileOpen(true);
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileSaving(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      const payload: Record<string, string> = {
        displayName: profileName.trim(),
        department: profileDepartment,
      };
      if (newPassword.trim()) {
        if (currentPassword) payload.currentPassword = currentPassword;
        payload.newPassword = newPassword.trim();
      }
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Could not update profile.");
      }
      if (json?.user) {
        setUser({ ...user, ...json.user });
      }
      setCurrentPassword("");
      setNewPassword("");
      setProfileMsg("Profile updated.");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Failed to save profile.");
    } finally {
      setProfileSaving(false);
    }
  }

  useEffect(() => {
    if (pathname === "/login") {
      brandLoadedRef.current = false;
      userLoadedRef.current = false;
      setPendingHref(null);
      return;
    }

    let active = true;
    if (!brandLoadedRef.current) {
      brandLoadedRef.current = true;
      void fetch("/api/knowledge-brain", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.brain?.brand?.companyName) {
            setBrandName(String(d.brain.brand.companyName));
          } else if (active && !d) {
            brandLoadedRef.current = false;
          }
        })
        .catch(() => {
          if (active) brandLoadedRef.current = false;
        });
    }

    if (!userLoadedRef.current) {
      userLoadedRef.current = true;
      void fetch("/api/me", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d?.user) {
            setUser((prev) => (prev && !prev.preview && d.user.preview ? prev : d.user));
          } else if (active && !d) {
            userLoadedRef.current = false;
          }
        })
        .catch(() => {
          if (active) userLoadedRef.current = false;
        });
    }

    return () => { active = false; };
  }, [pathname]);

  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      setPendingHref(null);
      window.scrollTo({ top: 0 });
    } else {
      setPendingHref(null);
    }
  }, [pathname]);

  useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => setPendingHref(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const prefetchRoute = useCallback(
    (href: string) => {
      if (prefetchedRef.current.has(href)) return;
      prefetchedRef.current.add(href);
      router.prefetch(href);
    },
    [router],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        petCtx?.setCopilotOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [petCtx]);

  if (pathname === "/login") {
    return <ShellContext.Provider value={context}>{children}</ShellContext.Provider>;
  }

  const renderNavItem = (item: NavItem) => {
    const routeActive = item.match(pathname);
    const isNavigatingTo = Boolean(pendingHref && pendingHref === item.href && pathname !== item.href);
    const active = pendingHref ? pendingHref === item.href : routeActive;
    const Icon = item.icon;

    return (
      <Link
        key={item.id}
        href={item.href}
        onMouseEnter={() => prefetchRoute(item.href)}
        onFocus={() => prefetchRoute(item.href)}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          setView(item.href.startsWith("/blog-intelligence") ? "blogs" : "social");
          setMobileOpen(false);
          if (pathname !== item.href) {
            setPendingHref(item.href);
          }
        }}
        aria-label={item.label}
        aria-current={routeActive ? "page" : undefined}
        title={collapsed ? item.label : undefined}
        className={`group relative flex h-9 w-full items-center rounded-lg px-3 text-left text-[13px] font-medium transition-all duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 motion-reduce:transition-none ${
          collapsed ? "justify-center gap-0 lg:px-0" : "justify-between"
        } ${
          active
            ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
            : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-100"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Icon
            size={16}
            strokeWidth={active ? 2 : 1.75}
            className={`shrink-0 transition-colors ${
              active
                ? "text-[#4F46E5] dark:text-indigo-300"
                : "text-slate-400 group-hover:text-slate-700 dark:text-zinc-500 dark:group-hover:text-zinc-200"
            }`}
          />
          <span className={collapsed ? "lg:sr-only" : "truncate text-[13px] tracking-tight"}>
            {item.label}
          </span>
        </div>
        {isNavigatingTo && !collapsed && (
          <LoaderCircle size={13} className="shrink-0 animate-spin text-[#4F46E5] dark:text-indigo-300" />
        )}
      </Link>
    );
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut({ redirect: false });
    } catch {
      // Ensure logout still navigates to /login cleanly even if Auth.js endpoint errors
    } finally {
      setUser(null);
      window.location.assign("/login");
    }
  };

  const signOutIconButton = (
    <button
      type="button"
      onClick={() => void handleSignOut()}
      disabled={signingOut}
      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-transparent text-rose-600 transition-colors hover:border-rose-200/80 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 disabled:cursor-wait disabled:opacity-60 motion-reduce:transition-none dark:text-rose-400 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/12 dark:hover:text-rose-300"
      aria-label="Sign out"
      title="Log out"
    >
      {signingOut ? <LoaderCircle size={15} className="animate-spin" /> : <LogOut size={15} strokeWidth={1.75} />}
    </button>
  );

  const displayUserName = user?.name?.trim() || `${brandName} Team`;
  const displayUserSubtitle = user?.email?.trim() || (user?.preview ? "Local preview" : "Workspace member");

  return (
    <ShellContext.Provider value={context}>
      <div className="min-h-screen bg-[#F9FAFB] text-slate-900 dark:bg-[#09090B] dark:text-zinc-100">
        {/* Desktop and Mobile Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-slate-200/80 bg-white text-slate-900 transition-[width,transform] duration-200 ease-out motion-reduce:transition-none dark:border-zinc-800/85 dark:bg-[#111114] dark:text-zinc-100 lg:translate-x-0 ${
            collapsed ? "w-64 lg:w-16" : "w-60 lg:w-60"
          } ${mobileOpen ? "translate-x-0" : "-translate-x-full"}`}
        >
          {/* Brand Header */}
          <div
            className={`flex shrink-0 items-center border-b border-slate-100 dark:border-zinc-800/80 ${
              collapsed
                ? "justify-between gap-2 px-3 py-3 lg:flex-col lg:justify-center lg:gap-2 lg:px-2 lg:py-3"
                : "h-14 justify-between gap-2 px-3.5"
            }`}
          >
            <Link
              href="/social-intelligence"
              className={`flex min-w-0 items-center gap-2.5 ${collapsed ? "lg:justify-center" : "flex-1"}`}
            >
              <img
                src="/meshdefend-logo.png"
                alt="MeshDefend"
                className="size-8 shrink-0 scale-125 object-contain"
              />

              <div className={`min-w-0 flex-1 ${collapsed ? "lg:hidden" : ""}`}>
                <div className="truncate text-[14px] font-bold tracking-tight text-slate-950 leading-tight dark:text-zinc-100">
                  {brandName}
                </div>
                <div className="truncate text-[10.5px] font-medium text-slate-500 leading-tight dark:text-zinc-400">
                  GTM OS
                </div>
              </div>
            </Link>

            {/* Collapse button for desktop */}
            <button
              type="button"
              onClick={() => setCollapsed((value) => !value)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={`hidden size-7 shrink-0 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 motion-reduce:transition-none dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 lg:grid ${
                collapsed ? "mx-auto" : "ml-auto"
              }`}
            >
              {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>

            {/* Close button for mobile */}
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
              className="ml-auto grid size-7.5 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 lg:hidden"
            >
              <X size={15} />
            </button>
          </div>

          {/* Navigation Sections */}
          <nav
            className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3 space-y-1"
            aria-label="Main navigation"
          >
            {navSections.map((section) => {
              const visibleItems = section.items.filter(
                (item) => !item.requiresRole || user?.roles?.includes(item.requiresRole),
              );
              if (visibleItems.length === 0) return null;
              return (
                <div key={section.id} className={section.label ? "pb-2" : undefined}>
                  {section.label && (
                    <div
                      className={`mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 ${
                        collapsed ? "lg:sr-only" : ""
                      }`}
                    >
                      {section.label}
                    </div>
                  )}
                  <div className="space-y-1">{visibleItems.map(renderNavItem)}</div>
                </div>
              );
            })}
          </nav>

          {/* User Footer */}
          <footer className="shrink-0 border-t border-slate-100 bg-white px-2.5 py-2.5 dark:border-zinc-800/80 dark:bg-[#111114]">
            {collapsed ? (
              <div className="flex flex-col items-center gap-2">
                <NotificationBell compact placement="sidebar" />
                <ThemeToggle compact className="size-8" />
                <button
                  type="button"
                  onClick={openProfileModal}
                  title={`${displayUserName} (${displayUserSubtitle}) — Profile settings`}
                  className="grid size-8 cursor-pointer place-items-center rounded-lg bg-[#EEF2FF] text-[11px] font-semibold text-[#4F46E5] hover:bg-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
                >
                  {initials(displayUserName)}
                </button>
                {signOutIconButton}
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <NotificationBell placement="sidebar" />
                  </div>
                  <ThemeToggle compact />
                </div>
                <div className="space-y-2 rounded-xl border border-slate-200/80 bg-[#FAFAFB] p-2 dark:border-zinc-800 dark:bg-[#17171B]">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#EEF2FF] text-[11px] font-semibold text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300">
                      {initials(displayUserName)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                          {displayUserName}
                        </span>
                        {user?.roles?.[0] && (
                          <span className="shrink-0 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-1.5 py-0.5 text-[9px] font-semibold uppercase text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                            {user.roles[0]}
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[10.5px] text-slate-500 dark:text-zinc-400">
                        {displayUserSubtitle}
                      </div>
                    </div>
                    {!user?.preview && (
                      <button
                        type="button"
                        onClick={openProfileModal}
                        aria-label="Profile & Password Settings"
                        title="Profile & Password"
                        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-slate-200/60 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        <Settings2 size={14} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={signingOut}
                    aria-label="Sign out"
                    className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-transparent bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:border-rose-200/80 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 disabled:cursor-wait disabled:opacity-60 dark:bg-zinc-900 dark:text-rose-400 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/12 dark:hover:text-rose-300"
                  >
                    {signingOut ? (
                      <LoaderCircle size={13} className="animate-spin" />
                    ) : (
                      <LogOut size={13} strokeWidth={1.75} />
                    )}
                    <span>{signingOut ? "Logging out…" : "Logout"}</span>
                  </button>
                </div>
              </div>
            )}
          </footer>
        </aside>

        {/* Mobile backdrop */}
        {mobileOpen && (
          <button
            className="fixed inset-0 z-30 bg-slate-950/20 backdrop-blur-xs transition-opacity dark:bg-black/60 lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          />
        )}

        {/* Main Content Area */}
        <div
          className={`min-h-screen transition-[margin] duration-200 ease-out motion-reduce:transition-none ${
            collapsed ? "lg:ml-16" : "lg:ml-60"
          }`}
        >
          <main className="relative min-h-screen pt-13 lg:pt-0">
            {pendingHref && (
              <div
                aria-hidden="true"
                className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-indigo-100/80 dark:bg-indigo-950/60 ${
                  collapsed ? "lg:left-16" : "lg:left-60"
                }`}
              >
                <div className="nav-progress-bar h-full w-1/2 bg-[#4F46E5] dark:bg-indigo-400" />
              </div>
            )}
            {/* Mobile Top Header */}
            <div className="fixed inset-x-0 top-0 z-20 flex h-13 items-center justify-between border-b border-slate-200 bg-white/95 backdrop-blur-sm px-3 dark:border-zinc-800/85 dark:bg-[#111114]/95 lg:hidden">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  className="grid size-8 place-items-center rounded-md text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 motion-reduce:transition-none dark:text-zinc-300 dark:hover:bg-zinc-800"
                  onClick={() => {
                    setCollapsed(false);
                    setMobileOpen(true);
                  }}
                  aria-label="Open navigation"
                >
                  <Menu size={17} strokeWidth={1.5} />
                </button>
                <div className="flex items-center gap-2">
                  <img
                    src="/meshdefend-logo.png"
                    alt="MeshDefend"
                    className="size-7 shrink-0 scale-125 object-contain"
                  />
                  <span className="text-[13.5px] font-bold tracking-tight text-slate-950 dark:text-zinc-100">{brandName}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <NotificationBell compact placement="header" />
                <ThemeToggle compact className="size-8" />
                <button
                  type="button"
                  onClick={() => petCtx?.setCopilotOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <Sparkles className="size-3 text-emerald-600 dark:text-emerald-400" />
                  Ask AI
                </button>
                <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-500 dark:text-zinc-400">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  Live
                </div>
              </div>
            </div>

            {children}
          </main>
        </div>
      </div>

      <Suspense fallback={null}>
        <GlobalMeshDefendPet />
      </Suspense>

      {profileOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs dark:bg-black/70">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-[#111114]">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-zinc-800">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-zinc-100">Account Profile & Password</h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">{user?.email || "MeshDefend Member"}</p>
              </div>
              <button
                type="button"
                onClick={() => setProfileOpen(false)}
                className="grid size-7 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X size={15} />
              </button>
            </div>

            <form className="mt-4 space-y-3" onSubmit={(e) => void saveProfile(e)}>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">Display Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="h-9.5 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">Department</label>
                <select
                  value={profileDepartment}
                  onChange={(e) => setProfileDepartment(e.target.value)}
                  className="h-9.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                >
                  <option value="GTM / Sales">GTM / Sales</option>
                  <option value="Security Intel">Security Intel</option>
                  <option value="Content">Content</option>
                  <option value="Leadership">Leadership</option>
                </select>
              </div>

              <div className="border-t border-slate-100 pt-3 dark:border-zinc-800">
                <div className="mb-2 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">
                  Change Password <span className="font-normal text-slate-400 dark:text-zinc-500">(optional)</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="password"
                    placeholder="Current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                  <input
                    type="password"
                    minLength={10}
                    placeholder="New password (10+)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                  />
                </div>
              </div>

              {profileErr && (
                <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300">{profileErr}</p>
              )}
              {profileMsg && (
                <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300">{profileMsg}</p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="h-9 cursor-pointer rounded-lg border border-slate-200 px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                >
                  {profileSaving && <LoaderCircle size={13} className="animate-spin" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ShellContext.Provider>
  );
}

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <WorkspacePetProvider>
      <AppShellInner>{children}</AppShellInner>
    </WorkspacePetProvider>
  );
}

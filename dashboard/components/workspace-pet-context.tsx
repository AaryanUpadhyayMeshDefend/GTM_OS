"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

export type ScopedPetEntity = {
  scope: "rfp" | "incident";
  entityId: string;
  title: string;
  subtitle?: string | null;
};

type WorkspacePetContextValue = {
  scopedEntity: ScopedPetEntity | null;
  registerScopedEntity: (entity: ScopedPetEntity) => void;
  clearScopedEntity: (entityId: string) => void;
  highlightedIds: Set<string>;
  spotlightNote: string | null;
  triggerSpotlight: (ids: string[], note?: string | null) => void;
  clearSpotlight: () => void;
  navigationTick: number;
  navigateAndSpotlight: (path: string, highlightIds?: string[], spotlightNote?: string | null) => void;
  copilotOpen: boolean;
  setCopilotOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
};

const WorkspacePetContext = createContext<WorkspacePetContextValue | null>(null);

export const PET_SPOTLIGHT_RING_CLASS =
  "ring-2 ring-[#f2562d] ring-offset-2 ring-offset-white dark:ring-offset-[#111114] shadow-[0_0_24px_rgba(242,86,45,0.28)] meshdefend-pet-spotlight";

export function WorkspacePetProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();

  const [scopedEntity, setScopedEntity] = useState<ScopedPetEntity | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(() => new Set());
  const [spotlightNote, setSpotlightNote] = useState<string | null>(null);
  const [navigationTick, setNavigationTick] = useState(0);
  const [copilotOpen, setCopilotOpen] = useState(false);

  const spotlightTimerRef = useRef<number | null>(null);

  const registerScopedEntity = useCallback((entity: ScopedPetEntity) => {
    setScopedEntity((prev) =>
      prev &&
      prev.scope === entity.scope &&
      prev.entityId === entity.entityId &&
      prev.title === entity.title &&
      prev.subtitle === entity.subtitle
        ? prev
        : entity,
    );
  }, []);

  const clearScopedEntity = useCallback((entityId: string) => {
    setScopedEntity((prev) => (prev && prev.entityId === entityId ? null : prev));
  }, []);

  const clearSpotlight = useCallback(() => {
    if (spotlightTimerRef.current !== null) {
      window.clearTimeout(spotlightTimerRef.current);
      spotlightTimerRef.current = null;
    }
    setHighlightedIds(new Set());
    setSpotlightNote(null);
  }, []);

  const triggerSpotlight = useCallback((ids: string[], note?: string | null) => {
    const cleanIds = ids.map((s) => s.trim()).filter(Boolean);
    if (cleanIds.length === 0) return;

    if (spotlightTimerRef.current !== null) {
      window.clearTimeout(spotlightTimerRef.current);
    }
    setHighlightedIds(new Set(cleanIds));
    setSpotlightNote(note ?? null);

    const tryScroll = () => {
      for (const id of cleanIds) {
        const el = document.querySelector(`[data-pet-entity-id="${CSS.escape(id)}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          return true;
        }
      }
      return false;
    };

    requestAnimationFrame(() => {
      if (!tryScroll()) {
        window.setTimeout(() => {
          if (!tryScroll()) {
            window.setTimeout(() => {
              if (!tryScroll()) {
                window.setTimeout(() => {
                  tryScroll();
                }, 1400);
              }
            }, 700);
          }
        }, 320);
      }
    });

    spotlightTimerRef.current = window.setTimeout(() => {
      setHighlightedIds(new Set());
      setSpotlightNote(null);
      spotlightTimerRef.current = null;
    }, 18_000);
  }, []);

  const navPollRef = useRef<number | null>(null);

  const navigateAndSpotlight = useCallback(
    (path: string, highlightIds?: string[], note?: string | null) => {
      if (!path.startsWith("/")) return;
      if (navPollRef.current !== null) {
        window.clearInterval(navPollRef.current);
        navPollRef.current = null;
      }

      const urlObj = new URL(path, window.location.origin);
      const targetPathname = urlObj.pathname;
      const targetSearch = urlObj.search;

      router.push(path);

      const finishNav = () => {
        setNavigationTick((t) => t + 1);
        if (highlightIds && highlightIds.length > 0) {
          triggerSpotlight(highlightIds, note ?? null);
        } else if (note) {
          setSpotlightNote(note);
          if (spotlightTimerRef.current !== null) window.clearTimeout(spotlightTimerRef.current);
          spotlightTimerRef.current = window.setTimeout(() => {
            setSpotlightNote(null);
            spotlightTimerRef.current = null;
          }, 9_000);
        }
      };

      const started = Date.now();
      navPollRef.current = window.setInterval(() => {
        const settled =
          window.location.pathname === targetPathname &&
          (window.location.search === targetSearch || Date.now() - started > 300);
        if (settled || Date.now() - started > 1500) {
          if (navPollRef.current !== null) {
            window.clearInterval(navPollRef.current);
            navPollRef.current = null;
          }
          finishNav();
        }
      }, 45);
    },
    [router, triggerSpotlight],
  );

  // Sync URL ?highlight=... automatically on initial landing / manual route navigation
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const rawHighlight = sp.get("highlight")?.trim();
    if (rawHighlight) {
      const ids = rawHighlight.split(",").map((s) => s.trim()).filter(Boolean);
      if (ids.length > 0) {
        triggerSpotlight(ids, sp.get("petNote"));
      }
    }
  }, [pathname, navigationTick, triggerSpotlight]);

  useEffect(() => {
    return () => {
      if (spotlightTimerRef.current !== null) {
        window.clearTimeout(spotlightTimerRef.current);
      }
      if (navPollRef.current !== null) {
        window.clearInterval(navPollRef.current);
      }
    };
  }, []);

  return (
    <WorkspacePetContext.Provider
      value={{
        scopedEntity,
        registerScopedEntity,
        clearScopedEntity,
        highlightedIds,
        spotlightNote,
        triggerSpotlight,
        clearSpotlight,
        navigationTick,
        navigateAndSpotlight,
        copilotOpen,
        setCopilotOpen,
      }}
    >
      {children}
      {spotlightNote && (
        <div
          role="status"
          className="pointer-events-auto fixed top-3 left-1/2 z-[58] flex -translate-x-1/2 items-center gap-2 rounded-full border border-orange-300/90 dark:border-orange-500/40 bg-white/95 dark:bg-[#18181b]/95 px-3.5 py-1.5 text-[11.5px] font-medium text-slate-900 dark:text-zinc-100 shadow-lg backdrop-blur"
        >
          <span className="inline-block size-2 rounded-full bg-[#f2562d]" />
          <span>{spotlightNote}</span>
          <button
            type="button"
            onClick={clearSpotlight}
            aria-label="Clear spotlight"
            className="ml-1 cursor-pointer rounded px-1 text-[10.5px] text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            ✕
          </button>
        </div>
      )}
    </WorkspacePetContext.Provider>
  );
}

export function useWorkspacePetOptional() {
  return useContext(WorkspacePetContext);
}

/** Registers an active detail drawer entity into the global Pet switcher without spawning duplicate pets. */
export function useRegisterPetEntity(entity: ScopedPetEntity | null) {
  const ctx = useWorkspacePetOptional();
  const registerScopedEntity = ctx?.registerScopedEntity;
  const clearScopedEntity = ctx?.clearScopedEntity;
  const scope = entity?.scope ?? null;
  const entityId = entity?.entityId ?? null;
  const title = entity?.title ?? null;
  const subtitle = entity?.subtitle ?? null;

  useEffect(() => {
    if (!registerScopedEntity || !clearScopedEntity || !scope || !entityId || !title) return;
    registerScopedEntity({ scope, entityId, title, subtitle });
    return () => {
      clearScopedEntity(entityId);
    };
  }, [registerScopedEntity, clearScopedEntity, scope, entityId, title, subtitle]);
}

/** Subscribes a page to URL query parameters both on mount and whenever Pet navigates dynamically. */
export function usePetUrlSync(handler: (params: URLSearchParams) => void) {
  const ctx = useWorkspacePetOptional();
  const pathname = usePathname();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const tick = ctx?.navigationTick ?? 0;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    handlerRef.current(sp);
  }, [pathname, tick]);
}

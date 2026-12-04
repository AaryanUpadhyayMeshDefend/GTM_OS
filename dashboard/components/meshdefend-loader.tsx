"use client";

import { useId } from "react";

type MeshDefendLoaderProps = {
  label?: string;
  compact?: boolean;
  className?: string;
};

/**
 * Centered MeshDefend emblem surrounded by two circular orbital rings tilted at +/-45deg
 * revolving in opposite directions cleanly in both light and dark themes.
 */
export function MeshDefendLoader({
  label,
  compact = false,
  className = "",
}: MeshDefendLoaderProps) {
  const uid = useId().replace(/:/g, "");
  const gradA = `md-orbit-a-${uid}`;
  const gradB = `md-orbit-b-${uid}`;

  const stageCls = compact ? "size-24" : "size-32";
  const logoCls = compact ? "size-9" : "size-11";

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-3 select-none ${className}`}
    >
      <div className={`relative flex items-center justify-center ${stageCls}`}>
        {/* Soft ambient aura behind emblem */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute size-14 rounded-full bg-[#f2562d]/15 blur-xl dark:bg-[#f2562d]/22"
        />

        {/* Ring 1: +45deg diagonal orbital plane (revolving clockwise) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 [transform:rotate(45deg)_scaleY(0.42)]"
        >
          <svg viewBox="0 0 120 120" className="absolute inset-0 size-full overflow-visible">
            <circle
              cx="60"
              cy="60"
              r="52"
              fill="none"
              className="stroke-slate-300/60 dark:stroke-zinc-700/70"
              strokeWidth="2.5"
            />
          </svg>
          <svg viewBox="0 0 120 120" className="meshdefend-orbit-cw absolute inset-0 size-full overflow-visible">
            <defs>
              <linearGradient id={gradA} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#f2562d" stopOpacity="1" />
                <stop offset="65%" stopColor="#fb923c" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#f2562d" stopOpacity="0" />
              </linearGradient>
            </defs>
            <circle
              cx="60"
              cy="60"
              r="52"
              fill="none"
              stroke={`url(#${gradA})`}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray="115 215"
            />
          </svg>
        </div>

        {/* Ring 2: -45deg diagonal orbital plane (revolving counter-clockwise) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 [transform:rotate(-45deg)_scaleY(0.42)]"
        >
          <svg viewBox="0 0 120 120" className="absolute inset-0 size-full overflow-visible">
            <circle
              cx="60"
              cy="60"
              r="52"
              fill="none"
              className="stroke-slate-300/60 dark:stroke-zinc-700/70"
              strokeWidth="2.5"
            />
          </svg>
          <svg viewBox="0 0 120 120" className="meshdefend-orbit-ccw absolute inset-0 size-full overflow-visible">
            <defs>
              <linearGradient id={gradB} x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#6366f1" stopOpacity="1" />
                <stop offset="65%" stopColor="#818cf8" stopOpacity="0.9" />
                <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
              </linearGradient>
            </defs>
            <circle
              cx="60"
              cy="60"
              r="52"
              fill="none"
              stroke={`url(#${gradB})`}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray="115 215"
            />
          </svg>
        </div>

        {/* Centered MeshDefend Emblem */}
        <img
          src="/meshdefend-logo.png"
          alt="MeshDefend"
          className={`relative z-10 object-contain drop-shadow-[0_2px_10px_rgba(242,86,45,0.22)] dark:drop-shadow-[0_0_16px_rgba(242,86,45,0.35)] ${logoCls}`}
        />
      </div>

      {label && (
        <span className="text-xs font-medium tracking-tight text-slate-500 dark:text-zinc-400">
          {label}
        </span>
      )}
    </div>
  );
}

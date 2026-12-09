"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Link2, LoaderCircle, Trash2, Upload } from "lucide-react";

type WebsiteMediaFieldProps = {
  label: string;
  value: string;
  onChange: (nextUrl: string) => void;
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
};

export function resolveWebsitePreviewUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/api/") || trimmed.startsWith("http://") || trimmed.startsWith("https://") || trimmed.startsWith("data:")) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    if (typeof window !== "undefined") {
      const host = window.location.hostname;
      if (host === "localhost" || host === "127.0.0.1") {
        // Website assets live on port 3001 during local side-by-side dev.
        return `http://localhost:3001${trimmed}`;
      }
    }
    return `https://www.meshdefend.ai${trimmed}`;
  }
  return trimmed;
}

/**
 * Shared image control supporting both direct server upload (/api/website/media ->
 * Supabase Storage or PostgreSQL) and external HTTPS / website-relative paths.
 */
export function WebsiteMediaField({
  label,
  value,
  onChange,
  placeholder = "Upload image or paste https://... URL",
  hint,
  disabled = false,
}: WebsiteMediaFieldProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    setPreviewFailed(false);
  }, [value]);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/website/media", {
        method: "POST",
        body: form,
      });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        throw new Error(json.error || `Upload failed (${res.status})`);
      }
      onChange(json.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setUploading(false);
    }
  }

  const previewSrc = resolveWebsitePreviewUrl(value);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">{label}</label>
        <div className="flex items-center gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            className="hidden"
            onChange={(e) => void handleFileSelect(e)}
            disabled={disabled || uploading}
          />
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
          >
            {uploading ? <LoaderCircle size={12} className="animate-spin" /> : <Upload size={12} />}
            {uploading ? "Uploading..." : "Upload Image"}
          </button>
          {value && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange("")}
              title="Clear image"
              className="inline-flex cursor-pointer items-center rounded-md border border-slate-200 dark:border-zinc-700 p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <Link2 size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-slate-400" />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          placeholder={placeholder}
          className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-8 pr-3 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400"
        />
      </div>

      {hint && <p className="text-[11px] text-slate-500 dark:text-zinc-400">{hint}</p>}
      {error && <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>}

      {value ? (
        previewFailed ? (
          <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/50 text-[11px] text-slate-500 dark:text-zinc-400">
            Preview unavailable for <code className="ml-1 font-mono">{value}</code>
          </div>
        ) : (
          <div className="relative h-28 w-full overflow-hidden rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-900">
            <img
              src={previewSrc}
              alt="Cover preview"
              className="h-full w-full object-cover"
              onError={(e) => {
                const img = e.currentTarget;
                if (img.src.startsWith("http://localhost:3001/")) {
                  img.src = `https://www.meshdefend.ai${value.trim()}`;
                } else {
                  setPreviewFailed(true);
                }
              }}
            />
          </div>
        )
      ) : (
        <div className="flex h-16 items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 text-[11px] text-slate-400">
          <ImagePlus size={14} />
          <span>Upload image (max 2.5 MB) or paste HTTPS / site URL</span>
        </div>
      )}
    </div>
  );
}

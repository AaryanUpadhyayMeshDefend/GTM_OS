import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_MAX_PDF_BYTES } from "./rfp-ssrf.js";

export const RFP_STORAGE_BUCKET = "rfp-pdfs";
export const RFP_MAX_PDF_BYTES = DEFAULT_MAX_PDF_BYTES; // 26,214,400 bytes (25 MiB)

const SAFE_RFP_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_STORAGE_FILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,180}\.pdf$/i;

export type SignedPdfUploadResult = {
  storageKey: string;
  signedUrl: string;
  token: string;
  mode?: "supabase" | "local";
};

function getSupabaseConfig(): { baseUrl: string; origin: string; secretKey: string } {
  const rawUrl = process.env.SUPABASE_URL?.trim() ?? "";
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? "";
  if (!rawUrl || !secretKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required for Supabase blob storage.");
  }
  const cleanUrl = rawUrl.replace(/\/+$/, "");
  const origin = new URL(cleanUrl).origin;
  return {
    baseUrl: `${cleanUrl}/storage/v1`,
    origin,
    secretKey,
  };
}

function supabaseHeaders(secretKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${secretKey}`,
    apikey: secretKey,
    ...(extra ?? {}),
  };
}

function encodeStoragePath(storageKey: string): string {
  return storageKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

/**
 * Returns true when both `SUPABASE_URL` and `SUPABASE_SECRET_KEY` are configured.
 */
export function isRfpBlobStorageConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SECRET_KEY?.trim());
}

/**
 * Resolves the local fallback storage root when Supabase blob storage is unavailable.
 */
export function getLocalRfpStorageDir(): string {
  const custom = process.env.RFP_LOCAL_STORAGE_DIR?.trim();
  return path.resolve(custom || path.join(os.tmpdir(), "meshdefend-rfp-pdfs"));
}

/**
 * Sanitizes filename and builds canonical storage key `rfps/${rfpId}/${timestamp}-${safeFilename}.pdf`.
 */
export function buildRfpPdfStorageKey(
  rfpId: string,
  filename: string,
  timestamp = Date.now(),
): string {
  const cleanId = rfpId.trim();
  if (!SAFE_RFP_ID_RE.test(cleanId)) {
    throw new Error("Invalid rfpId for storage key.");
  }

  const baseName = path.posix.basename(filename.replace(/\\/g, "/")).trim();
  const withoutExt = baseName.replace(/\.pdf$/i, "");
  const safeStem = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80) || "document";

  const safeTimestamp = Math.max(0, Math.floor(timestamp));
  return `rfps/${cleanId}/${safeTimestamp}-${safeStem}.pdf`;
}

/**
 * Prevents IDOR and path-traversal by verifying `storageKey` belongs strictly to `rfpId`.
 */
export function isStorageKeyOwnedByRfp(storageKey: string, rfpId: string): boolean {
  if (!storageKey || !rfpId) return false;
  if (!SAFE_RFP_ID_RE.test(rfpId)) return false;
  if (/[\0\\?\s#]/.test(storageKey) || storageKey.includes("..")) return false;

  let decoded: string;
  try {
    decoded = decodeURIComponent(storageKey);
  } catch {
    return false;
  }
  if (decoded !== storageKey || decoded.includes("..") || decoded.includes("\\")) {
    return false;
  }

  const segments = storageKey.split("/");
  if (segments.length !== 3) return false;
  if (segments[0] !== "rfps") return false;
  if (segments[1] !== rfpId) return false;
  if (!SAFE_STORAGE_FILE_RE.test(segments[2])) return false;
  if (segments[2].includes("..")) return false;

  return true;
}

function resolveLocalPathForKey(storageKey: string): string {
  if (/[\0\\?\s#]/.test(storageKey) || storageKey.includes("..")) {
    throw new Error("Invalid storage key: path traversal characters are forbidden.");
  }
  const segments = storageKey.split("/");
  if (segments.length !== 3 || segments[0] !== "rfps" || !SAFE_RFP_ID_RE.test(segments[1]) || !SAFE_STORAGE_FILE_RE.test(segments[2])) {
    throw new Error("Invalid storage key format.");
  }
  const root = getLocalRfpStorageDir();
  const resolved = path.resolve(root, ...segments);
  const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!resolved.startsWith(rootPrefix)) {
    throw new Error("Storage key resolved outside local RFP storage directory.");
  }
  return resolved;
}

/**
 * Stores a PDF buffer on local disk fallback when Supabase storage is unconfigured.
 */
export async function saveLocalRfpObject(
  storageKey: string,
  data: Buffer | Uint8Array,
  maxBytes = RFP_MAX_PDF_BYTES,
): Promise<{ storageKey: string; path: string; byteLength: number }> {
  if (data.byteLength > maxBytes) {
    throw new Error(`RFP PDF exceeds maxBytes (${maxBytes}).`);
  }
  const filePath = resolveLocalPathForKey(storageKey);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, data);
  return { storageKey, path: filePath, byteLength: data.byteLength };
}

/**
 * Reads a PDF buffer from local disk fallback while enforcing `maxBytes`.
 */
export async function readLocalRfpObject(
  storageKey: string,
  maxBytes = RFP_MAX_PDF_BYTES,
): Promise<Buffer> {
  const filePath = resolveLocalPathForKey(storageKey);
  const info = await stat(filePath);
  if (info.size > maxBytes) {
    throw new Error(`Local RFP object (${info.size} bytes) exceeds maxBytes (${maxBytes}).`);
  }
  const buf = await readFile(filePath);
  if (buf.byteLength > maxBytes) {
    throw new Error(`Local RFP object (${buf.byteLength} bytes) exceeds maxBytes (${maxBytes}).`);
  }
  return buf;
}

/**
 * Deletes a local disk fallback PDF object cleanly (ignoring missing files).
 */
export async function deleteLocalRfpObject(storageKey: string): Promise<void> {
  const filePath = resolveLocalPathForKey(storageKey);
  try {
    await unlink(filePath);
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw err;
  }
}

/**
 * Idempotently verifies or creates the private `rfp-pdfs` bucket in Supabase Storage
 * (or initializes the local fallback directory when Supabase is unconfigured).
 */
export async function ensureRfpBucket(
  fetchFn?: typeof fetch,
): Promise<{ bucket: string; created: boolean; mode: "supabase" | "local" }> {
  if (!isRfpBlobStorageConfigured() && !fetchFn) {
    await mkdir(getLocalRfpStorageDir(), { recursive: true });
    return { bucket: RFP_STORAGE_BUCKET, created: false, mode: "local" };
  }

  const doFetch = fetchFn ?? fetch;
  const { baseUrl, secretKey } = getSupabaseConfig();
  const checkRes = await doFetch(`${baseUrl}/bucket/${RFP_STORAGE_BUCKET}`, {
    method: "GET",
    headers: supabaseHeaders(secretKey),
  });

  if (checkRes.ok) {
    await checkRes.body?.cancel().catch(() => {});
    return { bucket: RFP_STORAGE_BUCKET, created: false, mode: "supabase" };
  }

  const checkText = await checkRes.text().catch(() => "");
  if (checkRes.status !== 404 && checkRes.status !== 400) {
    throw new Error(`Failed checking Supabase bucket ${RFP_STORAGE_BUCKET} (HTTP ${checkRes.status}): ${checkText}`);
  }

  const createRes = await doFetch(`${baseUrl}/bucket`, {
    method: "POST",
    headers: supabaseHeaders(secretKey, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      id: RFP_STORAGE_BUCKET,
      name: RFP_STORAGE_BUCKET,
      public: false,
      file_size_limit: RFP_MAX_PDF_BYTES,
      allowed_mime_types: ["application/pdf"],
    }),
  });

  if (createRes.status === 409) {
    await createRes.body?.cancel().catch(() => {});
    return { bucket: RFP_STORAGE_BUCKET, created: false, mode: "supabase" };
  }
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => "");
    throw new Error(`Failed creating Supabase bucket ${RFP_STORAGE_BUCKET} (HTTP ${createRes.status}): ${errText}`);
  }
  await createRes.body?.cancel().catch(() => {});
  return { bucket: RFP_STORAGE_BUCKET, created: true, mode: "supabase" };
}

/**
 * Issues a single-use Supabase signed upload URL for a PDF belonging to `rfpId`.
 */
export async function createSignedPdfUploadUrl(
  rfpId: string,
  filename: string,
  fetchFn?: typeof fetch,
): Promise<SignedPdfUploadResult> {
  const storageKey = buildRfpPdfStorageKey(rfpId, filename);

  if (!isRfpBlobStorageConfigured() && !fetchFn) {
    await mkdir(getLocalRfpStorageDir(), { recursive: true });
    return {
      storageKey,
      signedUrl: "",
      token: "",
      mode: "local",
    };
  }

  const doFetch = fetchFn ?? fetch;
  const { baseUrl, origin, secretKey } = getSupabaseConfig();
  const endpoint = `${baseUrl}/object/upload/sign/${RFP_STORAGE_BUCKET}/${encodeStoragePath(storageKey)}`;
  const res = await doFetch(endpoint, {
    method: "POST",
    headers: supabaseHeaders(secretKey, { "Content-Type": "application/json" }),
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Failed creating signed PDF upload URL (HTTP ${res.status}): ${errText}`);
  }

  const payload = (await res.json()) as { url?: string; signedURL?: string; token?: string };
  const rawSigned = payload.url || payload.signedURL || "";
  if (!rawSigned) {
    throw new Error("Supabase signed upload response did not include a signed URL.");
  }

  let signedUrl: string;
  if (/^https?:\/\//i.test(rawSigned)) {
    signedUrl = rawSigned;
  } else if (rawSigned.startsWith("/storage/v1/")) {
    signedUrl = `${origin}${rawSigned}`;
  } else {
    const rel = rawSigned.startsWith("/") ? rawSigned : `/${rawSigned}`;
    signedUrl = `${baseUrl}${rel}`;
  }

  let token = payload.token ?? "";
  if (!token) {
    try {
      token = new URL(signedUrl).searchParams.get("token") ?? "";
    } catch {
      token = "";
    }
  }

  return {
    storageKey,
    signedUrl,
    token,
    mode: "supabase",
  };
}

async function readSupabaseObjectWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const clRaw = res.headers.get("content-length");
  if (clRaw) {
    const declared = Number.parseInt(clRaw, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Supabase object Content-Length (${declared}) exceeds maxBytes (${maxBytes}).`);
    }
  }

  if (!res.body) {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Supabase object (${ab.byteLength} bytes) exceeds maxBytes (${maxBytes}).`);
    }
    return Buffer.from(ab);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`Supabase object download exceeded maxBytes (${maxBytes}).`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks, total);
}

/**
 * Downloads an RFP object from Supabase authenticated storage (or local fallback)
 * while strictly enforcing `maxBytes`.
 */
export async function downloadRfpObject(
  storageKey: string,
  maxBytes = RFP_MAX_PDF_BYTES,
  fetchFn?: typeof fetch,
): Promise<Buffer> {
  resolveLocalPathForKey(storageKey); // validates safe rfps/<id>/<name>.pdf shape

  if (!isRfpBlobStorageConfigured() && !fetchFn) {
    return readLocalRfpObject(storageKey, maxBytes);
  }

  const doFetch = fetchFn ?? fetch;
  const { baseUrl, secretKey } = getSupabaseConfig();
  const endpoint = `${baseUrl}/object/authenticated/${RFP_STORAGE_BUCKET}/${encodeStoragePath(storageKey)}`;
  const res = await doFetch(endpoint, {
    method: "GET",
    headers: supabaseHeaders(secretKey),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Failed downloading RFP object ${storageKey} (HTTP ${res.status}): ${errText}`);
  }

  return readSupabaseObjectWithLimit(res, maxBytes);
}

/**
 * Deletes an invalid or rejected RFP object cleanly from Supabase Storage (or local fallback).
 */
export async function deleteRfpObject(
  storageKey: string,
  fetchFn?: typeof fetch,
): Promise<void> {
  resolveLocalPathForKey(storageKey);

  if (!isRfpBlobStorageConfigured() && !fetchFn) {
    await deleteLocalRfpObject(storageKey);
    return;
  }

  const doFetch = fetchFn ?? fetch;
  const { baseUrl, secretKey } = getSupabaseConfig();
  const endpoint = `${baseUrl}/object/${RFP_STORAGE_BUCKET}/${encodeStoragePath(storageKey)}`;
  const res = await doFetch(endpoint, {
    method: "DELETE",
    headers: supabaseHeaders(secretKey),
  });

  if (res.status === 404) {
    await res.body?.cancel().catch(() => {});
    return;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Failed deleting RFP object ${storageKey} (HTTP ${res.status}): ${errText}`);
  }
  await res.body?.cancel().catch(() => {});
}

import { lookup as dnsLookupPromise } from "node:dns/promises";
import { isIP } from "node:net";

export const DEFAULT_MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MiB (26,214,400 bytes)
export const DEFAULT_SSRF_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_REDIRECTS = 5;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

export class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

export type DnsLookupAddress = {
  address: string;
  family?: number;
};

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<DnsLookupAddress[]>;

export type SsrfFetchOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
};

export type SsrfFetchResult = {
  url: string;
  status: number;
  ok: boolean;
  headers: Headers;
  contentType: string;
  body: Buffer;
  byteLength: number;
  redirectCount: number;
};

const defaultDnsLookup: DnsLookupFn = async (hostname, options) => {
  const results = await dnsLookupPromise(hostname, options);
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
};

function stripBracketsAndZone(rawIp: string): string {
  let clean = rawIp.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf("%");
  if (zoneIdx >= 0) {
    clean = clean.slice(0, zoneIdx);
  }
  return clean;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (isIP(ip) !== 4) return null;
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isBlockedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseIpv6Hextets(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let working = ip;
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Part = working.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  const left = doubleColonParts[0] ? doubleColonParts[0].split(":").filter(Boolean) : [];
  const right =
    doubleColonParts.length === 2 && doubleColonParts[1]
      ? doubleColonParts[1].split(":").filter(Boolean)
      : [];

  let groups: string[];
  if (doubleColonParts.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  if (groups.length !== 8) return null;
  const hextets = groups.map((g) => Number.parseInt(g, 16));
  if (hextets.some((h) => !Number.isInteger(h) || h < 0 || h > 0xffff)) return null;
  return hextets;
}

function hextetsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, private, CGNAT,
 * link-local/metadata, ULA, multicast, or unspecified address space.
 * Fails closed (returns `true`) for malformed inputs.
 */
export function isBlockedIp(ip: string): boolean {
  const clean = stripBracketsAndZone(ip);
  if (!clean) return true;

  const family = isIP(clean);
  if (family === 4) {
    const octets = parseIpv4Octets(clean);
    return octets ? isBlockedIpv4Octets(octets) : true;
  }

  if (family === 6) {
    const h = parseIpv6Hextets(clean);
    if (!h) return true;

    const allZeroPrefix = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0;
    // :: (unspecified) and ::1 (loopback)
    if (allZeroPrefix && h[5] === 0 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
      return true;
    }

    // ::ffff:0:0/96 IPv4-mapped IPv6 -> recursively validate embedded IPv4
    if (allZeroPrefix && h[5] === 0xffff) {
      return isBlockedIp(hextetsToIpv4(h[6], h[7]));
    }

    // ::/96 deprecated IPv4-compatible IPv6 -> recursively validate embedded IPv4
    if (allZeroPrefix && h[5] === 0 && (h[6] !== 0 || h[7] > 1)) {
      return isBlockedIp(hextetsToIpv4(h[6], h[7]));
    }

    // 64:ff9b::/96 NAT64 well-known prefix -> recursively validate embedded IPv4
    if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return isBlockedIp(hextetsToIpv4(h[6], h[7]));
    }

    // 2002::/16 6to4 -> recursively validate embedded IPv4
    if (h[0] === 0x2002) {
      return isBlockedIp(hextetsToIpv4(h[1], h[2]));
    }

    // fc00::/7 (Unique Local Addresses)
    if ((h[0] & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (Link-local)
    if ((h[0] & 0xffc0) === 0xfe80) return true;
    // fec0::/10 (Deprecated site-local)
    if ((h[0] & 0xffc0) === 0xfec0) return true;
    // ff00::/8 (Multicast)
    if ((h[0] & 0xff00) === 0xff00) return true;

    return false;
  }

  // Fail closed on unparseable address strings
  return true;
}

export function isBlockedHostname(hostname: string): boolean {
  const lower = stripBracketsAndZone(hostname).replace(/\.+$/, "");
  if (!lower) return true;
  if (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localdomain") ||
    lower.endsWith(".home.arpa") ||
    lower === "metadata.google.internal"
  ) {
    return true;
  }
  return false;
}

/**
 * Validates that a URL uses http/https without embedded credentials or internal hostnames,
 * and resolves DNS via `node:dns/promises` to block DNS-rebinding into private IP space.
 */
export async function validatePublicUrlWithDns(
  rawUrl: string,
  dnsLookup: DnsLookupFn | null = defaultDnsLookup,
  opts?: { requireHttps?: boolean },
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SsrfBlockedError("Invalid URL syntax.");
  }

  if (opts?.requireHttps) {
    if (parsed.protocol !== "https:") {
      throw new SsrfBlockedError(`Only secure HTTPS URLs are permitted (got ${parsed.protocol}).`);
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfBlockedError(`Blocked unsupported URL protocol: ${parsed.protocol}`);
  }

  if (parsed.username !== "" || parsed.password !== "") {
    throw new SsrfBlockedError("URLs containing embedded credentials are strictly rejected.");
  }

  const hostUnbracketed = stripBracketsAndZone(parsed.hostname);
  if (!hostUnbracketed || isBlockedHostname(hostUnbracketed)) {
    throw new SsrfBlockedError(`Blocked private or internal hostname: ${parsed.hostname || "<empty>"}`);
  }

  const ipFamily = isIP(hostUnbracketed);
  if (ipFamily !== 0) {
    if (isBlockedIp(hostUnbracketed)) {
      throw new SsrfBlockedError(`Blocked non-public IP literal: ${hostUnbracketed}`);
    }
    return parsed;
  }

  if (!hostUnbracketed.includes(".")) {
    throw new SsrfBlockedError(`Blocked single-label internal hostname: ${hostUnbracketed}`);
  }

  if (!dnsLookup) {
    return parsed;
  }

  const cleanDomain = hostUnbracketed.replace(/\.+$/, "");
  let resolved: DnsLookupAddress[];
  try {
    resolved = await dnsLookup(cleanDomain, { all: true });
  } catch (err) {
    throw new SsrfBlockedError(
      `DNS lookup failed for ${cleanDomain}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new SsrfBlockedError(`DNS lookup returned no addresses for ${cleanDomain}.`);
  }

  for (const record of resolved) {
    if (!record?.address || isBlockedIp(record.address)) {
      throw new SsrfBlockedError(
        `DNS resolved ${cleanDomain} to blocked IP address: ${record?.address ?? "<missing>"}`,
      );
    }
  }

  return parsed;
}

function isAsciiWhitespaceByte(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x0c;
}

/**
 * Checks leading magic bytes (`%PDF-`), tolerating up to 16 leading ASCII whitespace bytes.
 */
export function isValidPdfMagicBytes(buf: Buffer | Uint8Array): boolean {
  if (!buf || buf.byteLength < PDF_MAGIC.length) return false;
  let offset = 0;
  const maxOffset = Math.min(16, buf.byteLength - PDF_MAGIC.length);
  while (offset < maxOffset && isAsciiWhitespaceByte(buf[offset])) {
    offset += 1;
  }
  if (offset + PDF_MAGIC.length > buf.byteLength) return false;
  for (let i = 0; i < PDF_MAGIC.length; i++) {
    if (buf[offset + i] !== PDF_MAGIC[i]) return false;
  }
  return true;
}

async function readResponseWithLimit(
  res: Response,
  maxBytes: number,
  abortController: AbortController,
): Promise<Buffer> {
  const contentLengthRaw = res.headers.get("content-length");
  if (contentLengthRaw) {
    const declared = Number.parseInt(contentLengthRaw, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel().catch(() => {});
      abortController.abort(new Error(`Response Content-Length (${declared}) exceeds maxBytes (${maxBytes}).`));
      throw new Error(`Response Content-Length (${declared}) exceeds maxBytes (${maxBytes}).`);
    }
  }

  if (!res.body) {
    if (typeof res.arrayBuffer === "function") {
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        abortController.abort(new Error(`Response body (${ab.byteLength}) exceeds maxBytes (${maxBytes}).`));
        throw new Error(`Response body (${ab.byteLength}) exceeds maxBytes (${maxBytes}).`);
      }
      return Buffer.from(ab);
    }
    return Buffer.alloc(0);
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => {});
      abortController.abort(new Error(`Response stream exceeded maxBytes (${maxBytes}).`));
      throw new Error(`Response stream exceeded maxBytes (${maxBytes}).`);
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks, totalBytes);
}

/**
 * Performs an SSRF-safe HTTPS fetch with manual redirect hop validation and DNS lookup,
 * returning the live Response and final validated URL (preserving `.text()`/`.json()` streams).
 */
export async function ssrfSafeHttpsResponse(
  rawUrl: string,
  opts?: Omit<SsrfFetchOptions, "maxBytes" | "dnsLookup"> & {
    dnsLookup?: DnsLookupFn | null;
    allowHttp?: boolean;
  },
): Promise<{ response: Response; url: string; redirectCount: number }> {
  const fetchFn = opts?.fetchFn ?? fetch;
  const maxRedirects = opts?.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_SSRF_TIMEOUT_MS;
  const effectiveDns =
    opts?.dnsLookup !== undefined
      ? opts.dnsLookup
      : opts?.fetchFn
        ? null
        : defaultDnsLookup;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  let currentUrl = rawUrl;
  let method = (opts?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { ...(opts?.headers ?? {}) };
  let bodyPayload: string | Uint8Array | undefined = opts?.body;

  try {
    for (let redirectCount = 0; ; redirectCount++) {
      const validatedUrl = await validatePublicUrlWithDns(currentUrl, effectiveDns, {
        requireHttps: !opts?.allowHttp,
      });

      const response = await fetchFn(validatedUrl.toString(), {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : (bodyPayload as BodyInit | undefined),
        redirect: "manual",
        signal: controller.signal,
      });

      if (REDIRECT_STATUS_CODES.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");
        if (!location) {
          throw new Error(`HTTP ${response.status} redirect missing Location header.`);
        }
        if (redirectCount >= maxRedirects) {
          throw new SsrfBlockedError(`Exceeded maximum redirects (${maxRedirects}).`);
        }
        const nextUrl = new URL(location, validatedUrl);
        if (nextUrl.origin !== validatedUrl.origin) {
          for (const key of Object.keys(headers)) {
            const lowerKey = key.toLowerCase();
            if (lowerKey === "authorization" || lowerKey === "cookie") {
              delete headers[key];
            }
          }
        }
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && method !== "GET" && method !== "HEAD")
        ) {
          method = "GET";
          bodyPayload = undefined;
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      return { response, url: validatedUrl.toString(), redirectCount };
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Performs an SSRF-safe HTTP(S) fetch with manual redirect hop validation and bounded streaming.
 */
export async function ssrfSafeFetch(
  rawUrl: string,
  opts?: SsrfFetchOptions,
): Promise<SsrfFetchResult> {
  const fetchFn = opts?.fetchFn ?? fetch;
  const maxBytes = opts?.maxBytes ?? DEFAULT_MAX_PDF_BYTES;
  const maxRedirects = opts?.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_SSRF_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  let currentUrl = rawUrl;
  let method = (opts?.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { ...(opts?.headers ?? {}) };
  let bodyPayload: string | Uint8Array | undefined = opts?.body;

  try {
    for (let redirectCount = 0; ; redirectCount++) {
      const validatedUrl = await validatePublicUrlWithDns(currentUrl, opts?.dnsLookup);

      const response = await fetchFn(validatedUrl.toString(), {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : (bodyPayload as BodyInit | undefined),
        redirect: "manual",
        signal: controller.signal,
      });

      if (REDIRECT_STATUS_CODES.has(response.status)) {
        await response.body?.cancel().catch(() => {});
        const location = response.headers.get("location");
        if (!location) {
          throw new Error(`HTTP ${response.status} redirect missing Location header.`);
        }
        if (redirectCount >= maxRedirects) {
          throw new SsrfBlockedError(`Exceeded maximum redirects (${maxRedirects}).`);
        }
        const nextUrl = new URL(location, validatedUrl);
        if (nextUrl.origin !== validatedUrl.origin) {
          for (const key of Object.keys(headers)) {
            const lowerKey = key.toLowerCase();
            if (lowerKey === "authorization" || lowerKey === "cookie") {
              delete headers[key];
            }
          }
        }
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && method !== "GET" && method !== "HEAD")
        ) {
          method = "GET";
          bodyPayload = undefined;
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      const body = await readResponseWithLimit(response, maxBytes, controller);
      return {
        url: validatedUrl.toString(),
        status: response.status,
        ok: response.ok,
        headers: response.headers,
        contentType: response.headers.get("content-type") ?? "",
        body,
        byteLength: body.byteLength,
        redirectCount,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}

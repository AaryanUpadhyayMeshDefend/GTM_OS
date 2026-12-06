const CORPORATE_SUFFIX_REGEX =
  /\b(incorporated|inc|limited|ltd|llc|llp|corp|corporation|plc|gmbh|ag|sa|sarl|bv|nv|pty|pvt|co|company|group|holdings|technologies|technology|solutions|systems|services|labs|security|cybersecurity|software)\b/gi;

export function normalizeCompanyKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/https?:\/\/(?:www\.)?/g, "")
    .replace(/\.[a-z]{2,10}(?:\/.*)?$/g, "")
    .replace(CORPORATE_SUFFIX_REGEX, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

export function sqlNormalizeCompanyKeyExpr(columnExpr: string): string {
  return `trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(COALESCE(${columnExpr}, '')), 'https?://(?:www\\.)?', '', 'g'), '\\.[a-z]{2,10}(?:/.*)?$', '', 'g'), '\\y(incorporated|inc|limited|ltd|llc|llp|corp|corporation|plc|gmbh|ag|sa|sarl|bv|nv|pty|pvt|co|company|group|holdings|technologies|technology|solutions|systems|services|labs|security|cybersecurity|software)\\y', ' ', 'g'), '[^a-z0-9]+', ' ', 'g'))`;
}

export function isCooldownActive(cooldownUntil: string | Date | null | undefined, claimStatus: string): boolean {
  if (claimStatus === "closed" || claimStatus === "won") return false;
  if (!cooldownUntil) return false;
  const ts = new Date(cooldownUntil).getTime();
  return Number.isFinite(ts) && ts > Date.now();
}

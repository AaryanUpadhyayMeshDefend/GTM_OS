import type { Pool } from "pg";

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

export type OutreachLockForUpdateRow = {
  id: string;
  claimed_by_oid: string;
  claimed_by_name: string | null;
  claim_status: string;
  cooldown_until: string;
};

/**
 * Selects and row-locks a company's outreach lock inside an open transaction.
 * Uses `FOR UPDATE OF l` because PostgreSQL rejects bare `FOR UPDATE` on the
 * nullable side of the `LEFT JOIN app_users`.
 */
export async function findOutreachLockForUpdate(
  tx: Pick<Pool, "query">,
  normalizedCompany: string,
): Promise<OutreachLockForUpdateRow | undefined> {
  const res = await tx.query<OutreachLockForUpdateRow>(
    `SELECT l.id::text AS id,
            l.claimed_by_oid,
            COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
            l.claim_status,
            l.cooldown_until::text AS cooldown_until
       FROM account_outreach_locks l
       LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
      WHERE l.normalized_company = $1
      FOR UPDATE OF l`,
    [normalizedCompany],
  );
  return res.rows[0];
}

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export const RFP_SOURCES_SEED_VERSION = 6;

export type RfpCountryCode = "US" | "IN" | "ID";
export type RfpRecordKind = "ACTIVE_TENDER" | "PLAN_RUP";

export type RfpSourceType =
  | "sam_gov_api"
  | "us_sam_public"
  | "us_nyc_cityrecord"
  | "us_grants_gov"
  | "us_naspo"
  | "us_apex_html"
  | "us_state_feed"
  | "in_sbi_procurement"
  | "in_rbi_tenders"
  | "in_bob_tenders"
  | "in_cdac_tenders"
  | "in_railtel_tenders"
  | "in_sebi_tenders"
  | "in_tendersplus"
  | "in_aggregator"
  | "in_gem_cppp_probe"
  | "worldbank_procnotices"
  | "id_pengadaan_info"
  | "id_inaproc"
  | "id_lpse"
  | "id_sirup_rup";

export type RfpSourceSeedSpec = {
  name: string;
  country: RfpCountryCode;
  source_type: RfpSourceType;
  record_kind: RfpRecordKind;
  url: string;
  is_active: boolean;
  requires_api_key?: string;
  seed_version: number;
  lang: "en" | "id";
  notes?: string;
};

/**
 * Returns the default multi-country RFP/RFI source catalog (US, India, Indonesia)
 * with SAM.gov cleanly gated on `SAM_GOV_API_KEY`.
 */
export function getDefaultRfpSources(env: NodeJS.ProcessEnv = process.env): RfpSourceSeedSpec[] {
  const hasSamKey = Boolean(env.SAM_GOV_API_KEY?.trim());
  return [
    // United States (US) — Real Live Official Government Portals
    {
      name: "SAM.gov Opportunities v2 API",
      country: "US",
      source_type: "sam_gov_api",
      record_kind: "ACTIVE_TENDER",
      url: "https://api.sam.gov/opportunities/v2/search",
      is_active: hasSamKey,
      requires_api_key: "SAM_GOV_API_KEY",
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Official US federal opportunities API v2; automatically enabled when SAM_GOV_API_KEY is configured.",
    },
    {
      name: "SAM.gov Public Opportunities Search",
      country: "US",
      source_type: "us_sam_public",
      record_kind: "ACTIVE_TENDER",
      url: "https://sam.gov/api/prod/sgs/v1/search/?index=opp&page=0&size=25&sort=-modifiedDate&is_active=true",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Live official US federal SAM.gov active cybersecurity, backup, and IT solicitations feed.",
    },
    {
      name: "NYC OpenData City Record Solicitations",
      country: "US",
      source_type: "us_nyc_cityrecord",
      record_kind: "ACTIVE_TENDER",
      url: "https://data.cityofnewyork.us/resource/dg92-zbpx.json",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Official City of New York procurement solicitations Socrata API (IT, security, software, systems).",
    },
    {
      name: "Grants.gov Federal Cyber Grants API",
      country: "US",
      source_type: "us_grants_gov",
      record_kind: "ACTIVE_TENDER",
      url: "https://api.grants.gov/v1/api/search2",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Official US federal cybersecurity & cyberinfrastructure grant/RFP search endpoint.",
    },
    {
      name: "Washington APEX Bid Match",
      country: "US",
      source_type: "us_apex_html",
      record_kind: "ACTIVE_TENDER",
      url: "https://washingtonapex.org/resources/bid-match/",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Email-subscription APEX accelerator page (disabled in favor of live open US government feeds).",
    },
    {
      name: "New York State Contract Reporter (Public Feed)",
      country: "US",
      source_type: "us_state_feed",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.nyscr.ny.gov/adsOpenRss.cfm",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Legacy NYSCR RSS endpoint currently returns HTTP 404.",
    },
    {
      name: "NASPO ValuePoint (50-State IT/Cyber Cooperatives)",
      country: "US",
      source_type: "us_naspo",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.naspovaluepoint.org/solicitations/",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "NASPO ValuePoint multi-state master cooperative IT, Storage, Public Safety & Emerging Tech solicitations.",
    },
    {
      name: "US State & Municipal Cyber Resilience RFPs (Public Feed)",
      country: "US",
      source_type: "us_state_feed",
      record_kind: "ACTIVE_TENDER",
      url: "https://news.google.com/rss/search?q=(%22request+for+proposal%22+OR+%22RFP%22)+(%22ransomware%22+OR+%22backup%22+OR+%22disaster+recovery%22+OR+%22cyber+resilience%22)+(%22county%22+OR+%22city+of%22+OR+%22state+of%22)+when:14d&hl=en-US&gl=US&ceid=US:en",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Disabled in favor of direct official SAM.gov, NYC City Record, and Grants.gov procurement feeds.",
    },

    // India (IN) — Real Live Public Bank & Regulatory Tenders
    {
      name: "SBI Official Procurement & GITC RFPs",
      country: "IN",
      source_type: "in_sbi_procurement",
      record_kind: "ACTIVE_TENDER",
      url: "https://sbi.bank.in/web/sbi-in-the-news/procurement-news",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "State Bank of India GITC & LHO IT/Cybersecurity/Firewall/SOC/Storage RFPs with direct NIT/RFP PDFs.",
    },
    {
      name: "RBI Official Tenders Portal",
      country: "IN",
      source_type: "in_rbi_tenders",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.rbi.org.in/Scripts/bs_viewTenders.aspx",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Reserve Bank of India IT, Data Centre, Network Traffic Analysis & System RFPs with official rbidocs PDFs.",
    },
    {
      name: "Bank of Baroda Corporate Office Tenders",
      country: "IN",
      source_type: "in_bob_tenders",
      record_kind: "ACTIVE_TENDER",
      url: "https://bankofbaroda.bank.in/tenders/corporate-office",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Bank of Baroda Corporate Office SIEM, VAPT, Server & IT Security RFPs with direct downloadable PDF packets.",
    },
    {
      name: "C-DAC Official Tenders (MeitY India)",
      country: "IN",
      source_type: "in_cdac_tenders",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.cdac.in/index.aspx?id=tenders",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Centre for Development of Advanced Computing AI/DC Cloud Infrastructure, HPC, and Application Support tenders.",
    },
    {
      name: "RailTel Corporation Active Tenders",
      country: "IN",
      source_type: "in_railtel_tenders",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.railtel.in/tenders/active-tenders.html",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "RailTel India public PSU telecom, router supply, optical fiber, and network operations GeM bids.",
    },
    {
      name: "SEBI Official Tenders (ITD & GeM)",
      country: "IN",
      source_type: "in_sebi_tenders",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.sebi.gov.in/sebiweb/about/AboutAction.do?doTender=yes",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Securities and Exchange Board of India software licensing, ITD infrastructure, and GeM-routed tenders with PDFs.",
    },
    {
      name: "TendersPlus India Active Feed",
      country: "IN",
      source_type: "in_tendersplus",
      record_kind: "ACTIVE_TENDER",
      url: "https://tendersplus.com/active-tender",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Public Indian eProcure/GeM tender aggregator for IT, security, and telecom solicitations.",
    },
    {
      name: "World Bank ICB & Digital Tenders (India)",
      country: "IN",
      source_type: "worldbank_procnotices",
      record_kind: "ACTIVE_TENDER",
      url: "https://search.worldbank.org/api/v2/procnotices?format=json&rows=60&project_ctry_code=IN&notice_status=Published",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "World Bank International Competitive Bidding (IFB/REOI) digital, State Data Centre, MIS & ICT tenders in India.",
    },
    {
      name: "India GeM BidPlus Public Portal (Probe)",
      country: "IN",
      source_type: "in_gem_cppp_probe",
      record_kind: "ACTIVE_TENDER",
      url: "https://bidplus.gem.gov.in/all-bids",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Homepage CAPTCHA-gated; use individual bid URLs in [+ Track Manual URL] (zero CAPTCHA bypass).",
    },
    {
      name: "India CPPP Central Public Procurement Portal (Probe)",
      country: "IN",
      source_type: "in_gem_cppp_probe",
      record_kind: "ACTIVE_TENDER",
      url: "https://etenders.gov.in/eprocure/app",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Interactive session/CAPTCHA portal; enable manually for bounded individual notice URL probes.",
    },
    {
      name: "TenderHut India (Cyber / Backup / Veeam)",
      country: "IN",
      source_type: "in_aggregator",
      record_kind: "ACTIVE_TENDER",
      url: "https://www.tenderhut.in/search?q=cyber+backup+veeam+ransomware",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "Legacy search URL returns HTTP 404; use manual Track URL for individual TenderHut notices.",
    },

    // Indonesia (ID) — Real Live LPSE / INAPROC Feeds
    {
      name: "Pengadaan.info Live LPSE Indonesia",
      country: "ID",
      source_type: "id_pengadaan_info",
      record_kind: "ACTIVE_TENDER",
      url: "https://pengadaan.info/lelang",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "id",
      notes: "Live Indonesian LPSE procurement tender aggregator linking lpse.*.go.id packets & IDR HPS budgets.",
    },
    {
      name: "World Bank ICB & Digital Tenders (Indonesia)",
      country: "ID",
      source_type: "worldbank_procnotices",
      record_kind: "ACTIVE_TENDER",
      url: "https://search.worldbank.org/api/v2/procnotices?format=json&rows=60&project_ctry_code=ID&notice_status=Published",
      is_active: true,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "en",
      notes: "World Bank International Competitive Bidding (IFB/REOI) DC Co-Location, ICT Data Center & ITS tenders in Indonesia.",
    },
    {
      name: "INAPROC Pengadaan Nasional",
      country: "ID",
      source_type: "id_inaproc",
      record_kind: "ACTIVE_TENDER",
      url: "https://inaproc.id/",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "id",
      notes: "National Indonesian electronic procurement portal (HTTP 403 WAF outside authorized gateway).",
    },
    {
      name: "LPSE Provinsi DKI Jakarta (SPSE)",
      country: "ID",
      source_type: "id_lpse",
      record_kind: "ACTIVE_TENDER",
      url: "https://lpse.jakarta.go.id/eproc4/lelang",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "id",
      notes: "Consolidated under spse.inaproc.id; disabled in favor of Pengadaan.info Live LPSE.",
    },
    {
      name: "LPSE Kementerian Keuangan RI (SPSE)",
      country: "ID",
      source_type: "id_lpse",
      record_kind: "ACTIVE_TENDER",
      url: "https://lpse.kemenkeu.go.id/eproc4/lelang",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "id",
      notes: "Ministry LPSE endpoint blocked outside Indonesian IP ranges; tracked via Pengadaan.info Live LPSE.",
    },
    {
      name: "SiRUP LKPP Rencana Umum Pengadaan (RUP)",
      country: "ID",
      source_type: "id_sirup_rup",
      record_kind: "PLAN_RUP",
      url: "https://sirup.lkpp.go.id/sirup/ro",
      is_active: false,
      seed_version: RFP_SOURCES_SEED_VERSION,
      lang: "id",
      notes: "Indonesian RUP procurement plans; strictly isolated as PLAN_RUP.",
    },
  ];
}

export const DEFAULT_RFP_SOURCES: RfpSourceSeedSpec[] = getDefaultRfpSources(process.env);

let seedDone = false;

export function resetRfpSourcesSeedState(): void {
  seedDone = false;
}

/**
 * Seeds default RFP sources idempotently using `seed_version`:
 * - Inserts missing sources (`ON CONFLICT (name) DO NOTHING`).
 * - Syncs `url` and `is_active` (plus metadata) for non-`user_overridden` rows
 *   whenever the code `seed_version` is newer than the DB `seed_version`.
 * - Preserves manual Admin toggles where `user_overridden = true`.
 */
export async function seedRfpSources(
  pool: Pool,
  force = false,
  env: NodeJS.ProcessEnv = process.env,
  sourcesOverride?: RfpSourceSeedSpec[],
): Promise<{ inserted: number; synced: number }> {
  if (seedDone && !force) {
    return { inserted: 0, synced: 0 };
  }

  const catalog = sourcesOverride ?? getDefaultRfpSources(env);
  let inserted = 0;
  let synced = 0;

  for (const src of catalog) {
    const effectiveActive = src.requires_api_key
      ? Boolean(env[src.requires_api_key]?.trim())
      : src.is_active;

    const insertRes = await pool.query(
      `INSERT INTO rfp_sources_registry (
         id, name, country, source_type, record_kind, url, lang,
         is_active, user_overridden, seed_version
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9)
       ON CONFLICT (name) DO NOTHING`,
      [
        randomUUID(),
        src.name,
        src.country,
        src.source_type,
        src.record_kind,
        src.url,
        src.lang,
        effectiveActive,
        src.seed_version,
      ],
    );
    inserted += insertRes.rowCount ?? 0;

    const updateRes = await pool.query(
      `UPDATE rfp_sources_registry
          SET url = $2,
              is_active = $3,
              country = $4,
              source_type = $5,
              record_kind = $6,
              lang = $7,
              seed_version = $8,
              updated_at = NOW()
        WHERE name = $1
          AND COALESCE(user_overridden, false) = false
          AND COALESCE(seed_version, 0) < $8`,
      [
        src.name,
        src.url,
        effectiveActive,
        src.country,
        src.source_type,
        src.record_kind,
        src.lang,
        src.seed_version,
      ],
    );
    synced += updateRes.rowCount ?? 0;
  }

  seedDone = true;
  return { inserted, synced };
}

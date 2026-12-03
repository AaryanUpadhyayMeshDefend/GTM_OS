import test from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import {
  cleanExtraInfo,
  CSV_REPORT_HEADERS,
  CSV_REPORT_TITLE,
  escapeCsvCell,
  extractArticleTextAndLinks,
  formatIncidentsCsv,
  generateDeepIncidentDossier,
  isOfficialDisclosureUrl,
  resolveGoogleNewsUrl,
} from "./incident-dossier.js";

test("formatIncidentsCsv emits exact 18-column MeshDefend header, BOM, formula guard, and escapes commas/quotes", () => {
  assert.equal(escapeCsvCell("=CMD('calc')"), "'=CMD('calc')");
  assert.equal(escapeCsvCell("+1-800"), "'+1-800");
  assert.equal(escapeCsvCell("2026-11-27"), "2026-11-27");
  const csv = formatIncidentsCsv([
    {
      reported_date: "2026-11-21",
      event_type: "UPDATE",
      victim: "Osaki Electric Co., Ltd.",
      country: "Japan",
      sector: "Manufacturing / smart meters",
      first_public_disclosure: "2026-11-18",
      material_update_date: "2026-11-20",
      verified_attack_facts: 'VERIFIED: Ransomware hit "virtual servers", external network disconnected.',
      updates_detail: "MATERIAL UPDATE vs prior brief: details confirmed.",
      disruption_downtime: "CONFIRMED: Manufacturing halted.",
      recovery_status: "CONFIRMED: Backup data intact, phased restart underway.",
      not_confirmed: "NOT CONFIRMED: Attacker identity, ransom payment.",
      official_source_url: "https://www.osaki.co.jp/ja/notice/20261120.html",
      additional_source_urls: "https://example.com/news",
      resoc_operational_fit: "HYPOTHESIS: Clean-room integrity checks. No evidence MeshDefend was deployed.",
      buyer_role_suggested: "Suggested roles only: CIO / cyber-recovery lead.",
      people_to_contact: "Head of Manufacturing IT (SUGGESTED JOB TITLES, NOT VERIFIED INDIVIDUALS).",
      outreach_sensitivity: "HIGH",
      outreach_sensitivity_reason: "HIGH: recovery active. Defer outreach.",
      next_action: "DEFER UNTIL RECOVERY",
    },
  ]);

  assert.equal(csv.startsWith("\uFEFF"), true);
  const lines = csv.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], CSV_REPORT_TITLE);
  const headerCols = lines[1].split(",");
  assert.equal(headerCols.length, 18);
  assert.deepEqual(headerCols, [...CSV_REPORT_HEADERS]);
  assert.match(lines[2], /^2026-11-21,UPDATE,"Osaki Electric Co\., Ltd\.",Japan/);
  assert.match(lines[2], /""virtual servers""/);
  assert.match(lines[2], /,DEFER UNTIL RECOVERY$/);
});

test("generateDeepIncidentDossier grounds prompt in ephemeral fetch, blocks hallucinated URLs, and saves 19 fields", async () => {
  let savedParams: any[] = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM cyber_incidents") && sql.includes("WHERE id = $1")) {
        return {
          rows: [
            {
              id: "inc-osaki",
              victim: "Osaki Electric Co., Ltd.",
              victim_normalized: "osaki-electric",
              title: "Osaki Electric discloses ransomware disruption",
              kind: "incident",
              attack_type: "ransomware",
              country: "JP",
              sector: "Manufacturing",
              severity: "high",
              incident_date: "2026-11-17",
              reported_date: "2026-11-21",
              summary: "Osaki Electric confirmed virtual server encryption.",
              source_count: 2,
              event_type: "NEW",
              verified_attack_facts: "",
              first_public_disclosure: "2026-11-18",
              material_update_date: "",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_sources")) {
        return {
          rows: [
            {
              source_name: "Osaki Official Notice",
              title: "Notice Regarding Cyber Incident",
              canonical_url: "https://www.osaki.co.jp/ja/notice/20261120.html",
              published_at_utc: new Date("2026-11-20T09:00:00Z"),
              attribution_label: null,
            },
            {
              source_name: "BleepingComputer",
              title: "Osaki Electric halts plants after ransomware",
              canonical_url: "https://bleepingcomputer.com/news/security/osaki",
              published_at_utc: new Date("2026-11-21T03:00:00Z"),
              attribution_label: null,
            },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes("FROM people_tracker_posts")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM workspace_brand_config") || sql.includes("workspace_")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("UPDATE cyber_incidents")) {
        savedParams = params;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL in mockPool: ${sql}`);
    },
  } as unknown as Pool;

  assert.equal(isOfficialDisclosureUrl("https://www.osaki.co.jp/ja/notice/20261120.html", "Osaki Electric Co., Ltd."), true);
  assert.equal(isOfficialDisclosureUrl("https://bleepingcomputer.com/news/security/osaki", "Osaki Electric"), false);

  let capturedArticleExcerptInPrompt = "";
  const out = await generateDeepIncidentDossier(mockPool, "inc-osaki", {
    fetchFn: (async () => ({
      ok: true,
      headers: new Headers({ "content-type": "text/html" }),
      text: async () => "<html><body><p>Osaki Electric confirmed virtual server encryption at Saitama factory on Nov 17. Backups remain intact.</p></body></html>",
    })) as unknown as typeof fetch,
    llmFn: async ({ userPrompt }) => {
      capturedArticleExcerptInPrompt = userPrompt;
      return {
        event_type: "UPDATE",
        victim: "Osaki Electric Co., Ltd.",
        country: "Japan",
        sector: "Manufacturing / Smart Meters",
        first_public_disclosure: "2026-11-18",
        material_update_date: "2026-11-20",
        verified_attack_facts: "VERIFIED: Osaki Electric confirmed virtual server encryption affecting Saitama factory operations.",
        extra_info: "- Osaki Electric confirmed virtual server encryption affecting Saitama factory operations.\n- Company notified local police and isolated smart-meter telemetry gateways.",
        updates_detail: "MATERIAL UPDATE vs 18 Nov brief: confirmed intact backups and staged restart.",
        disruption_downtime: "CONFIRMED: Saitama plant production halted after network isolation.",
        recovery_status: "CONFIRMED: Backup data intact; phased restoration underway.",
        not_confirmed: "NOT CONFIRMED: Attacker identity, ransom payment, full resumption date.",
        official_source_url: "https://evil-hallucinated-site.com/fake.html",
        additional_source_urls: "https://bleepingcomputer.com/news/security/osaki",
        buyer_role_suggested: "Suggested roles only: CIO / Head of Manufacturing IT.",
        people_to_contact: "Head of Manufacturing IT (SUGGESTED JOB TITLES, NOT VERIFIED INDIVIDUALS).",
        outreach_sensitivity: "HIGH",
        outreach_sensitivity_reason: "HIGH: Manufacturing recovery active; defer outreach.",
        next_action: "DEFER UNTIL RECOVERY",
        resoc_operational_fit: "HYPOTHESIS: Phased clean-room validation fits.",
        clean_headline: "Osaki Electric confirms ransomware disruption at Saitama plant",
      };
    },
  });

  assert.match(capturedArticleExcerptInPrompt, /Saitama factory on Nov 17/);
  // Must replace hallucinated URL with real allowlisted official source URL
  assert.equal(out.dossier.official_source_url, "https://www.osaki.co.jp/ja/notice/20261120.html");
  assert.equal(out.dossier.next_action, "DEFER UNTIL RECOVERY");
  assert.equal(out.dossier.resoc_operational_fit, "HYPOTHESIS: Phased clean-room validation fits.");
  assert.equal(savedParams[0], "inc-osaki");
  assert.equal(savedParams[12], "https://www.osaki.co.jp/ja/notice/20261120.html");
  assert.equal(savedParams[18], "DEFER UNTIL RECOVERY");
  assert.equal(savedParams[19], "HYPOTHESIS: Phased clean-room validation fits.");
  assert.equal(savedParams[20], "Osaki Electric confirms ransomware disruption at Saitama plant");
  assert.equal(savedParams[26], "Company notified local police and isolated smart-meter telemetry gateways.");
  assert.equal(out.dossier.extra_info, "Company notified local police and isolated smart-meter telemetry gateways.");
});

test("cleanExtraInfo drops duplicate facts already covered in description and preserves unmentioned context", () => {
  const deduped = cleanExtraInfo(
    "- Osaki Electric halted Saitama production after network isolation.\n- Police and Japanese CERT were notified; external smart-meter telemetry remained isolated.",
    [
      "CONFIRMED: Osaki Electric halted Saitama production after network isolation.",
      "NOT CONFIRMED: Attacker identity",
    ],
  );
  assert.equal(
    deduped,
    "Police and Japanese CERT were notified; external smart-meter telemetry remained isolated.",
  );
  assert.equal(cleanExtraInfo("No additional information disclosed.", ["Summary"]), "");
});

test("resolveGoogleNewsUrl unwraps DotsSplashUi batchexecute payloads safely", async () => {
  const mockFetch = (async (url: string) => {
    if (String(url).includes("/rss/articles/")) {
      return {
        ok: true,
        url: String(url),
        text: async () =>
          `<div data-n-a-sg="sig123" data-n-a-ts="1795857144" data-n-a-id="CBMtest123"></div>`,
      };
    }
    return {
      ok: true,
      url: String(url),
      text: async () =>
        `)]}'\n[["wrb.fr","Fbv4je","[\\"garturlres\\",\\"https://www.equinor.com/news/20261711-equinor-detected-cyber-attack\\",1]"]]`,
    };
  }) as unknown as typeof fetch;

  const decoded = await resolveGoogleNewsUrl(
    "https://news.google.com/rss/articles/CBMtest123?oc=5",
    mockFetch,
  );
  assert.equal(decoded, "https://www.equinor.com/news/20261711-equinor-detected-cyber-attack");
});

test("extractArticleTextAndLinks tolerates empty article shells and captures outbound official notice URLs", () => {
  const html = `
    <html>
      <body>
        <nav>Menu Home Contact</nav>
        <article></article>
        <div class="content">
          <p>Norwegian energy firm Equinor confirmed an IT cyberattack on 17 November 2026 18:55 CET and stated operations remained normal in its official update.</p>
          <a href="https://www.equinor.com/news/20261711-equinor-detected-cyber-attack">Official statement</a>
          <a href="https://twitter.com/share">Tweet</a>
        </div>
        <footer>Copyright notice</footer>
      </body>
    </html>
  `;
  const out = extractArticleTextAndLinks(html, "https://therecord.media/equinor-attack", "Equinor ASA", 2000);
  assert.match(out.text, /Norwegian energy firm Equinor confirmed an IT cyberattack/);
  assert.equal(out.text.includes("Menu Home"), false);
  assert.deepEqual(out.outboundOfficialLinks, ["https://www.equinor.com/news/20261711-equinor-detected-cyber-attack"]);
});

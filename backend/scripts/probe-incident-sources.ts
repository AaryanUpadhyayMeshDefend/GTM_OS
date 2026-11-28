import { DEFAULT_INCIDENT_SOURCES } from "../src/services/incident-sources-seed.js";
import { collectFromSource } from "../src/services/incident-collectors.js";

async function main() {
  const active = DEFAULT_INCIDENT_SOURCES.filter((s) => s.is_active);
  console.log(`Probing ${active.length} active cyber incident sources...\n`);
  const results: Array<{
    layer: number;
    country: string;
    name: string;
    status: "OK" | "SKIPPED" | "FAIL";
    count: number;
    detail: string;
  }> = [];

  for (let i = 0; i < active.length; i += 4) {
    const chunk = active.slice(i, i + 4);
    const settled = await Promise.all(
      chunk.map(async (src) => {
        try {
          const out = await collectFromSource({
            id: `probe-${src.name}`,
            name: src.name,
            source_type: src.source_type,
            url: src.url,
            layer: src.layer,
            tier: src.tier,
            country_focus: src.country_focus,
            lang: src.lang,
            etag: null,
            last_modified: null,
            requires_attribution: src.requires_attribution ?? null,
          });
          if (out.skippedReason) {
            return { layer: src.layer, country: src.country_focus, name: src.name, status: "SKIPPED" as const, count: 0, detail: out.skippedReason };
          }
          return {
            layer: src.layer,
            country: src.country_focus,
            name: src.name,
            status: "OK" as const,
            count: out.items.length,
            detail: out.items[0]?.title.slice(0, 70) || "(0 entries)",
          };
        } catch (err) {
          return {
            layer: src.layer,
            country: src.country_focus,
            name: src.name,
            status: "FAIL" as const,
            count: 0,
            detail: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );
    results.push(...settled);
    await new Promise((r) => setTimeout(r, 900));
  }

  for (const r of results) {
    console.log(`[L${r.layer}][${r.country.padEnd(6)}][${r.status.padEnd(7)}] ${r.name.padEnd(36)} items=${String(r.count).padStart(2)} | ${r.detail}`);
  }
  const okCount = results.filter((r) => r.status === "OK" && r.count > 0).length;
  const zeroCount = results.filter((r) => r.status === "OK" && r.count === 0).length;
  const failCount = results.filter((r) => r.status === "FAIL").length;
  console.log(`\nSummary: ${okCount} returning items, ${zeroCount} empty 200s, ${failCount} failed, ${results.length} total.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

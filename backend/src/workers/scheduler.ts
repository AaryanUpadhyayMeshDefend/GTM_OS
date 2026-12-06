import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { firstString, record } from "../lib/social-normalization.js";
import { createPeopleTrackerService, peopleTrackerQueue } from "../services/people-tracker.js";
import { registerSkillsWorker } from "../lib/skills/runtime.js";
import { registerLinkedInIngestionWorker } from "./linkedin-ingestion-worker.js";
import { runDailyBlogSync } from "../routes/blog-intelligence.js";
import { loadBrandBrain, SHARED_WORKSPACE_OID } from "../services/knowledge-brain.js";
import { runFollowUpReminderSweeper, runMorningTeamDigest } from "../services/team-digests.js";
import {
  drainPendingIncidentsWithLock,
  resumeBackfill180dIfPending,
  runIncidentCollect,
  seedIncidentSources,
} from "../services/incident-pipeline.js";
import { runFollowupWatchJob } from "../services/incident-qualification-service.js";
import { seedRfpSources } from "../services/rfp-sources-seed.js";
import { runCountryHarvest } from "../services/rfp-harvesters.js";
import { analyzeAndPersistRfp, type RfpAnalyzeInput } from "../services/rfp-graph.js";
import { mapRawHarvestedToAnalyzeInput } from "../routes/rfps.js";
import { buildDeterministicNoticeKey, computeCanonicalUrlHash, type RfpCountry } from "../lib/rfp-contracts.js";
import {
  getApifyScheduleStatus,
  hiringManualQueue,
  runHiringSync,
  seedHiringRegistry,
  type HiringSyncMode,
} from "../services/hiring-pipeline.js";
import { resolveHiringApifyToken } from "../services/hiring-collectors/apify-collectors.js";

const dailyScanQueue = "social-linkedin-daily-scan";
const blogDailySyncQueue = "blog-intelligence-daily-sync";
const incidentCollectQueue = "cyber-incident-collect";
const incidentDigestQueue = "cyber-incident-digest";
const incidentBacklogDrainQueue = "cyber-incident-backlog-drain";
const rfpHarvestUsQueue = "rfp.harvest.us";
const rfpHarvestInQueue = "rfp.harvest.in";
const rfpHarvestIdQueue = "rfp.harvest.id";
const rfpHarvestAllQueue = "rfp.harvest.all";
const rfpAnalyzeQueue = "rfp.analyze";
const rfpExpireCheckQueue = "rfp.expire-check";
const hiringFreeSyncQueue = "hiring-radar-free-sync";
const hiringDailyApifyQueue = "hiring-radar-daily-apify";

async function reconcileOrphanedJobsOnBoot(pool: Pool) {
  try {
    await pool.query(
      `UPDATE people_tracker_runs pr
          SET status = 'FAILED',
              completed_at = NOW(),
              error = COALESCE(NULLIF(pr.error, ''), 'Interrupted during backend restart; click Retry daily collection to resume.')
        WHERE pr.status IN ('QUEUED', 'RUNNING')
          AND (
            NOT EXISTS (
              SELECT 1 FROM pgboss.job j
               WHERE j.name = $1
                 AND j.state IN ('created', 'active', 'retry')
                 AND (j.data->>'runId' = pr.id::text OR (pr.run_type = 'daily' AND j.started_on IS NOT NULL))
            )
            OR (pr.status = 'RUNNING' AND pr.started_at < NOW() - INTERVAL '30 minutes')
          )`,
      [peopleTrackerQueue],
    );

    await pool.query(
      `UPDATE linkedin_skill_sessions s
          SET status = 'idle',
              active_job_id = NULL,
              updated_at = NOW()
        WHERE s.status = 'running'
          AND (
            s.active_job_id IS NULL
            OR NOT EXISTS (
              SELECT 1 FROM pgboss.job j
               WHERE j.id = s.active_job_id
                 AND j.state IN ('created', 'active', 'retry')
            )
            OR s.updated_at < NOW() - INTERVAL '30 minutes'
          )`,
    );

    await pool.query(
      `UPDATE linkedin_corpus_sync_runs cr
          SET status = 'FAILED',
              completed_at = NOW(),
              error = COALESCE(NULLIF(cr.error, ''), 'Interrupted during backend restart.')
        WHERE cr.status IN ('QUEUED', 'RUNNING')
          AND (
            NOT EXISTS (
              SELECT 1 FROM pgboss.job j
               WHERE j.name = 'linkedin-corpus-ingestion'
                 AND j.state IN ('created', 'active', 'retry')
                 AND j.data->>'runId' = cr.run_id::text
            )
            OR cr.created_at < NOW() - INTERVAL '60 minutes'
          )`,
    );

    await pool.query(
      `UPDATE incident_pipeline_runs ir
          SET status = 'failed',
              completed_at = NOW(),
              errors = COALESCE(ir.errors, '[]'::jsonb) || '[{"stage":"scheduler","error":"Interrupted during backend restart."}]'::jsonb
        WHERE ir.status = 'running'
          AND ir.started_at < NOW() - INTERVAL '10 seconds'`,
    );

    await pool.query(
      `UPDATE hiring_pipeline_runs hr
          SET status = 'FAILED',
              completed_at = NOW(),
              error = COALESCE(NULLIF(hr.error, ''), 'Interrupted during backend restart.')
        WHERE hr.status IN ('QUEUED', 'RUNNING')
          AND (
            NOT EXISTS (
              SELECT 1 FROM pgboss.job j
               WHERE j.name = $1
                 AND j.state IN ('created', 'active', 'retry')
                 AND j.data->>'runId' = hr.id::text
            )
            OR hr.created_at < NOW() - INTERVAL '30 minutes'
          )`,
      [hiringManualQueue],
    );
  } catch (err) {
    console.warn("[Scheduler] Non-fatal orphan job reconciliation warning:", err instanceof Error ? err.message : err);
  }
}

export async function registerBackgroundSchedulers(input: {
  pool: Pool;
  boss: PgBoss;
  peopleTracker: () => ReturnType<typeof createPeopleTrackerService>;
  runDailySocialScan: () => Promise<void>;
  peopleAutoScan: boolean;
}) {
  const { pool, boss, peopleTracker, runDailySocialScan, peopleAutoScan } = input;

  await reconcileOrphanedJobsOnBoot(pool);
  await registerSkillsWorker(pool, boss);
  const brain = await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null);
  const tz = brain?.brand.timezone || "Asia/Kolkata";
  const peopleCron = brain?.brand.peopleSyncCron || "0 10 * * *";
  const socialCron = brain?.brand.socialSyncCron || "0 9 * * *";
  const blogCron = brain?.brand.blogSyncCron || "0 9 * * *";

  if (process.env.APIFY_API_TOKEN) {
    await boss.createQueue(peopleTrackerQueue, {
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 0,
    });
    await boss.work(peopleTrackerQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
      for (const job of jobs) {
        const runId = firstString(record(job.data).runId);
        if (runId) await peopleTracker().runPeopleTrackerCollection(runId);
        else if (peopleAutoScan) await peopleTracker().queueDailyPeopleRun();
      }
    });
    if (peopleAutoScan) {
      await boss.schedule(peopleTrackerQueue, peopleCron, {}, {
        tz,
        missed: "once",
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        retryLimit: 0,
      });
      console.log(`Daily People Tracker collection enabled (${peopleCron} ${tz}); each profile is capped by PEOPLE_TRACKER_DAILY_LIMIT_PER_TARGET.`);
    }
  }

  try {
    await registerLinkedInIngestionWorker(boss, pool);
  } catch (err) {
    console.warn("[LinkedIn] Could not register ingestion worker:", err);
  }

  if (process.env.SOCIAL_AUTO_SCAN_ENABLED === "true") {
    await boss.createQueue(dailyScanQueue, {
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 3,
      retryDelay: 60,
      retryBackoff: true,
    });
    await boss.work(dailyScanQueue, { batchSize: 1, localConcurrency: 1 }, async () => runDailySocialScan());
    await boss.schedule(dailyScanQueue, socialCron, {}, {
      tz,
      missed: "once",
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 3,
      retryDelay: 60,
      retryBackoff: true,
    });
    console.log(`Daily LinkedIn watchlist scan enabled (${socialCron} ${tz}; maximum 350 saved posts per run). Pilot the Actor before enabling in production.`);
  }

  try {
    await boss.createQueue(blogDailySyncQueue, {
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 2,
      retryDelay: 60,
    });
    await boss.work(blogDailySyncQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runDailyBlogSync(pool);
    });
    await boss.schedule(blogDailySyncQueue, blogCron, {}, {
      tz,
      missed: "once",
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 2,
      retryDelay: 60,
    });
    console.log(`Daily Blog Intelligence automated sync scheduled (${blogCron} ${tz}).`);
  } catch (err) {
    console.warn("[Blog Intelligence] Could not schedule daily blog sync:", err);
  }

  try {
    await seedIncidentSources(pool);
    await boss.createQueue(incidentCollectQueue, {
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 1,
      retryDelay: 60,
    });
    await boss.work(incidentCollectQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runIncidentCollect(pool, { daysBack: 2 });
      await drainPendingIncidentsWithLock(pool, {
        maxNewsItems: 48,
        autoDeepBrief: true,
        autoDeepBriefLimit: 4,
      });
    });
    await boss.schedule(incidentCollectQueue, "0 */2 * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 1,
      retryDelay: 60,
    });

    await boss.createQueue(incidentBacklogDrainQueue, {
      expireInSeconds: 900,
      heartbeatSeconds: 60,
      retryLimit: 0,
    });
    await boss.work(incidentBacklogDrainQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await drainPendingIncidentsWithLock(pool, {
        maxNewsItems: 28,
        autoDeepBrief: true,
        autoDeepBriefLimit: 4,
      });
    });
    await boss.schedule(incidentBacklogDrainQueue, "*/15 * * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 900,
      heartbeatSeconds: 60,
      retryLimit: 0,
    });

    await boss.createQueue(incidentDigestQueue, {
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 1,
      retryDelay: 60,
    });
    await boss.work(incidentDigestQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runIncidentCollect(pool, { daysBack: 2 });
      await drainPendingIncidentsWithLock(pool, {
        maxNewsItems: 120,
        autoDeepBrief: true,
        autoDeepBriefLimit: 10,
      });
    });
    await boss.schedule(incidentDigestQueue, "0 8 * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 1,
      retryDelay: 60,
    });
    const incidentFollowupQueue = "cyber-incident-followup-monitor";
    await boss.createQueue(incidentFollowupQueue, {
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    await boss.work(incidentFollowupQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runFollowupWatchJob(pool, { limit: 6 });
    });
    await boss.schedule(incidentFollowupQueue, "20 */2 * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    console.log(`Cyber Incidents 24h auto-collect (0 */2 * * *), 15m drain (*/15 * * * *), followup monitor (20 */2 * * *), and daily 24h digest + briefs (0 8 * * * ${tz}) scheduled.`);
    void resumeBackfill180dIfPending(pool);
  } catch (err) {
    console.warn("[Cyber Incidents] Could not schedule collect/digest jobs:", err);
  }

  try {
    const teamDigestQueue = "team-morning-digest";
    const teamFollowUpQueue = "team-followup-sweeper";

    await boss.createQueue(teamDigestQueue, {
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    await boss.work(teamDigestQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runMorningTeamDigest(pool);
    });
    await boss.schedule(teamDigestQueue, "30 9 * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });

    await boss.createQueue(teamFollowUpQueue, {
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    await boss.work(teamFollowUpQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await runFollowUpReminderSweeper(pool);
    });
    await boss.schedule(teamFollowUpQueue, "15 * * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    console.log(`Team Morning Digest (30 9 * * * ${tz}) and Follow-Up Sweeper (15 * * * *) scheduled.`);
  } catch (err) {
    console.warn("[Team Digests] Could not schedule morning digest or follow-up sweeper:", err);
  }

  try {
    await seedRfpSources(pool);

    const runScheduledRfpCountryHarvest = async (country: RfpCountry, sourceIds?: string[]) => {
      const harvested = await runCountryHarvest(pool, country, { sourceIds });
      // Interleave round-robin across portals so one large feed never starves smaller official portals
      const buckets = new Map<string, typeof harvested>();
      for (const item of harvested) {
        const key = item.sourceName || item.sourceType;
        const list = buckets.get(key) ?? [];
        list.push(item);
        buckets.set(key, list);
      }
      const balanced: typeof harvested = [];
      const arrays = [...buckets.values()];
      const maxLen = Math.max(0, ...arrays.map((a) => a.length));
      for (let i = 0; i < maxLen && balanced.length < 300; i++) {
        for (const arr of arrays) {
          if (i < arr.length && balanced.length < 300) balanced.push(arr[i]);
        }
      }

      for (const item of balanced) {
        const noticeKey = buildDeterministicNoticeKey({
          country: item.country,
          stableNoticeId: item.externalNoticeId ?? undefined,
          buyerOrg: item.buyerOrg ?? "",
          opportunityTitle: item.title,
          deadlineUtc: item.deadlineAt ?? undefined,
        });
        const urlHash = computeCanonicalUrlHash(item.sourceUrl, item.sourceUrl);
        const existing = await pool.query<{ canonical_url_hash: string; bid_deadline_utc: string | null }>(
          `SELECT canonical_url_hash, bid_deadline_utc::text
             FROM rfp_opportunities
            WHERE normalized_notice_key = $1 OR canonical_url_hash = $2
            LIMIT 1`,
          [noticeKey.normalizedNoticeKey, urlHash],
        );
        const existingDeadlineIso = existing.rows[0]?.bid_deadline_utc
          ? (() => {
              const d = new Date(existing.rows[0].bid_deadline_utc);
              return Number.isNaN(d.getTime()) ? null : d.toISOString();
            })()
          : null;
        const incomingDeadlineIso = item.deadlineAt
          ? (() => {
              const d = new Date(item.deadlineAt);
              return Number.isNaN(d.getTime()) ? null : d.toISOString();
            })()
          : null;
        const unchanged =
          Boolean(existing.rows[0]) &&
          existing.rows[0].canonical_url_hash === urlHash &&
          existingDeadlineIso === incomingDeadlineIso;

        const analyzeInput = mapRawHarvestedToAnalyzeInput(item, SHARED_WORKSPACE_OID);
        await analyzeAndPersistRfp(pool, {
          ...analyzeInput,
          skipLlm: unchanged,
        }).catch((err) => {
          console.warn(`[RFP Radar] Failed analyzing ${country} item "${item.title}":`, err);
        });
      }
    };

    for (const [queueName, country, cronExpr] of [
      [rfpHarvestUsQueue, "US", "0 */2 * * *"],
      [rfpHarvestInQueue, "IN", "20 */2 * * *"],
      [rfpHarvestIdQueue, "ID", "40 */2 * * *"],
    ] as const) {
      await boss.createQueue(queueName, {
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        retryLimit: 1,
        retryDelay: 60,
      });
      await boss.work(queueName, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
        const jobData = record(jobs[0]?.data);
        const sourceIds = Array.isArray(jobData.sourceIds)
          ? jobData.sourceIds.filter((s): s is string => typeof s === "string")
          : undefined;
        await runScheduledRfpCountryHarvest(country, sourceIds);
      });
      await boss.schedule(queueName, cronExpr, {}, {
        tz,
        missed: "once",
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        retryLimit: 1,
        retryDelay: 60,
      });
    }

    await boss.createQueue(rfpHarvestAllQueue, {
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 1,
      retryDelay: 60,
    });
    await boss.work(rfpHarvestAllQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
      const jobData = record(jobs[0]?.data);
      const sourceIds = Array.isArray(jobData.sourceIds)
        ? jobData.sourceIds.filter((s): s is string => typeof s === "string")
        : undefined;
      for (const country of ["US", "IN", "ID"] as const) {
        await runScheduledRfpCountryHarvest(country, sourceIds);
      }
    });

    await boss.createQueue(rfpAnalyzeQueue, {
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    await boss.work(rfpAnalyzeQueue, { batchSize: 1, localConcurrency: 2 }, async (jobs) => {
      for (const job of jobs) {
        const payload = job.data as RfpAnalyzeInput | undefined;
        if (payload && typeof payload === "object") {
          await analyzeAndPersistRfp(pool, payload);
        }
      }
    });

    await boss.createQueue(rfpExpireCheckQueue, {
      expireInSeconds: 300,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    await boss.work(rfpExpireCheckQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
      await pool.query(
        `UPDATE rfp_opportunities
            SET portal_status = 'deadline_passed',
                verified_status_summary = CASE
                  WHEN bid_deadline_display <> '' THEN 'Deadline Passed (' || bid_deadline_display || ')'
                  ELSE 'Deadline Passed'
                END,
                updated_at = NOW()
          WHERE bid_deadline_utc IS NOT NULL
            AND bid_deadline_utc < NOW()
            AND portal_status NOT IN ('deadline_passed', 'cancelled')`,
      );
    });
    await boss.schedule(rfpExpireCheckQueue, "20 * * * *", {}, {
      tz,
      missed: "once",
      expireInSeconds: 300,
      heartbeatSeconds: 60,
      retryLimit: 1,
    });
    console.log(`RFP / RFI Radar harvesters (US/IN/ID) and hourly expire check (${tz}) scheduled.`);
  } catch (err) {
    console.warn("[RFP Radar] Could not schedule RFP Radar harvesters:", err);
  }

  try {
    await seedHiringRegistry(pool);
    await boss.createQueue(hiringManualQueue, {
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 0,
    });
    await boss.work(hiringManualQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
      for (const job of jobs) {
        const data = record(job.data);
        const runId = firstString(data.runId);
        const mode = (firstString(data.mode) || "free_all") as HiringSyncMode;
        await runHiringSync(pool, {
          existingRunId: runId || undefined,
          mode,
          triggeredByOid: firstString(data.triggeredByOid) || "system",
          hoursOld: typeof data.hoursOld === "number" ? data.hoursOld : undefined,
          maxResults: typeof data.maxResults === "number" ? data.maxResults : undefined,
          includeExecBatches: Boolean(data.includeExecBatches),
          countries: Array.isArray(data.countries) ? data.countries.filter((c): c is string => typeof c === "string") : undefined,
        });
      }
    });

    if (process.env.HIRING_FREE_SOURCES_AUTO_SCAN_ENABLED !== "false") {
      await boss.createQueue(hiringFreeSyncQueue, {
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        retryLimit: 1,
        retryDelay: 60,
      });
      await boss.work(hiringFreeSyncQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
        await runHiringSync(pool, { mode: "free_all", triggeredByOid: "scheduler" });
      });
      await boss.schedule(hiringFreeSyncQueue, "30 6 * * *", {}, {
        tz,
        missed: "once",
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        retryLimit: 1,
      });
      const existingHiringRuns = await pool
        .query<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM hiring_pipeline_runs`)
        .catch(() => ({ rows: [{ cnt: 1 }] }));
      if ((existingHiringRuns.rows[0]?.cnt ?? 1) === 0) {
        await boss.send(hiringFreeSyncQueue, { bootstrap: true }).catch(() => {});
        console.log("[Hiring Radar] Queued initial $0 free bootstrap sync for empty database.");
      }
      console.log(`Hiring Radar daily free ATS/boards sync scheduled (30 6 * * * ${tz}).`);
    }

    if (process.env.HIRING_AUTO_SCAN_ENABLED === "true" && resolveHiringApifyToken()) {
      await boss.createQueue(hiringDailyApifyQueue, {
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        retryLimit: 0,
      });
      await boss.work(hiringDailyApifyQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
        const status = await getApifyScheduleStatus(pool);
        if (!status.due) {
          console.log(`[Hiring Radar] 3-day Apify scan skipped (${status.hoursSinceLast ?? 0}h since last run; waiting for 70h+).`);
          return;
        }
        await runHiringSync(pool, {
          mode: "apify_3day",
          triggeredByOid: "scheduler",
          hoursOld: 80,
          includeExecBatches: true,
        });
      });
      await boss.schedule(hiringDailyApifyQueue, "30 7 * * *", {}, {
        tz,
        missed: "once",
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        retryLimit: 0,
      });
      console.log(`Hiring Radar 3-day Apify scan check enabled (daily check 30 7 * * * ${tz}; runs every >=70h with 80h overlap).`);
    }
  } catch (err) {
    console.warn("[Hiring Radar] Could not register Hiring Radar schedulers:", err);
  }
}

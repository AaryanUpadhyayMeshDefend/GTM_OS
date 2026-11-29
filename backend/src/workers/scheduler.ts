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

const dailyScanQueue = "social-linkedin-daily-scan";
const blogDailySyncQueue = "blog-intelligence-daily-sync";
const incidentCollectQueue = "cyber-incident-collect";
const incidentDigestQueue = "cyber-incident-digest";
const incidentBacklogDrainQueue = "cyber-incident-backlog-drain";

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
    console.log(`Cyber Incidents 24h auto-collect (0 */2 * * *), 15m drain (*/15 * * * *), and daily 24h digest + briefs (0 8 * * * ${tz}) scheduled.`);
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
}

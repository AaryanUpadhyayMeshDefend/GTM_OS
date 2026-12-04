import type { Pool } from "pg";

async function insertNotification(
  pool: Pool,
  input: {
    recipientOid: string;
    kind: string;
    title: string;
    body: string;
    linkUrl: string;
    entityType: string;
    entityId: string;
  },
) {
  try {
    await pool.query(
      `INSERT INTO team_notifications (recipient_oid, actor_oid, kind, title, body, link_url, entity_type, entity_id)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7)`,
      [
        input.recipientOid,
        input.kind,
        input.title.slice(0, 200),
        input.body.slice(0, 500),
        input.linkUrl,
        input.entityType,
        input.entityId,
      ],
    );
  } catch {
    // Non-fatal
  }
}

async function dispatchOptionalWebhook(summaryTitle: string, summaryBody: string) {
  const webhookUrl = process.env.SLACK_TEAM_WEBHOOK_URL?.trim();
  if (!webhookUrl || !/^https:\/\//i.test(webhookUrl)) return;
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `*${summaryTitle}*\n${summaryBody}`,
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch (err) {
    console.warn("[TeamDigest] Optional webhook dispatch failed:", err instanceof Error ? err.message : err);
  }
}

export async function runMorningTeamDigest(pool: Pool): Promise<{ recipientsNotified: number; summary: string }> {
  const [incidentsRes, locksExpiringRes, pendingDraftsRes, hiringRes, recipientsRes] = await Promise.all([
    pool.query<{ cnt: number; critical_cnt: number }>(
      `SELECT COUNT(*)::int AS cnt,
              COUNT(*) FILTER (WHERE severity IN ('critical', 'high'))::int AS critical_cnt
         FROM cyber_incidents
        WHERE first_seen_at >= now() - interval '24 hours'
          AND triage_status <> 'dismissed'`,
    ),
    pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
         FROM account_outreach_locks
        WHERE claim_status IN ('claimed', 'contacted', 'replied')
          AND cooldown_until BETWEEN now() AND now() + interval '48 hours'`,
    ),
    pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM generated_drafts WHERE status IN ('pending', 'flagged_warning')`,
    ),
    pool.query<{ cnt: number; exec_cnt: number }>(
      `SELECT COUNT(*)::int AS cnt,
              COUNT(*) FILTER (WHERE seniority_tier IN ('c_suite', 'vp_head'))::int AS exec_cnt
         FROM hiring_signals
        WHERE first_seen_at >= now() - interval '24 hours'
          AND deleted_at IS NULL
          AND triage_status <> 'dismissed'`,
    ).catch(() => ({ rows: [{ cnt: 0, exec_cnt: 0 }] })),
    pool.query<{ entra_oid: string }>(
      `SELECT u.entra_oid
         FROM app_users u
         LEFT JOIN user_notification_prefs p ON p.owner_oid = u.entra_oid
        WHERE u.active = true
          AND COALESCE(p.morning_digest_enabled, true) = true`,
    ),
  ]);

  const incTotal = incidentsRes.rows[0]?.cnt ?? 0;
  const incCrit = incidentsRes.rows[0]?.critical_cnt ?? 0;
  const locksExpiring = locksExpiringRes.rows[0]?.cnt ?? 0;
  const pendingDrafts = pendingDraftsRes.rows[0]?.cnt ?? 0;
  const hiringTotal = hiringRes.rows[0]?.cnt ?? 0;
  const hiringExec = hiringRes.rows[0]?.exec_cnt ?? 0;

  const title = "MeshDefend 09:30 IST Morning GTM Brief";
  const summary =
    `Last 24h: ${incTotal} cyber incidents (${incCrit} critical/high) · ` +
    `${hiringTotal} hiring signals (${hiringExec} C-Suite/VP) · ` +
    `${pendingDrafts} LinkedIn drafts awaiting review · ` +
    `${locksExpiring} outreach lock(s) expiring within 48h.`;

  let notified = 0;
  for (const row of recipientsRes.rows) {
    await insertNotification(pool, {
      recipientOid: row.entra_oid,
      kind: "morning_digest",
      title,
      body: summary,
      linkUrl: "/team/analytics",
      entityType: "digest",
      entityId: new Date().toISOString().slice(0, 10),
    });
    notified++;
  }

  if (incTotal > 0 || hiringTotal > 0 || pendingDrafts > 0 || locksExpiring > 0) {
    await dispatchOptionalWebhook(title, summary);
  }

  return { recipientsNotified: notified, summary };
}

type DueAlertRow = {
  owner_oid: string;
  kind: string;
  entity_type: string;
  entity_id: string;
  title: string;
  body: string;
  link_url: string;
};

async function safeDueQuery(pool: Pool, sql: string, params: unknown[]): Promise<DueAlertRow[]> {
  try {
    const res = await pool.query<DueAlertRow>(sql, params);
    return res.rows;
  } catch {
    return [];
  }
}

export async function runFollowUpReminderSweeper(
  pool: Pool,
  options?: { recipientOid?: string },
): Promise<{ remindersSent: number }> {
  const recipientOid = options?.recipientOid ?? null;

  // Delete completed one-time tasks after 24h and roll over daily tasks from prior days before reminder sweeps.
  try {
    await pool.query(
      `DELETE FROM personal_todos
        WHERE ($1::text IS NULL OR owner_oid = $1)
          AND recurrence = 'one_time'
          AND is_completed = true
          AND completed_at IS NOT NULL
          AND completed_at <= now() - interval '24 hours'`,
      [recipientOid],
    );
    await pool.query(
      `UPDATE personal_todos
          SET is_completed = false,
              completed_at = NULL,
              due_date = ((now() AT TIME ZONE 'UTC') - (COALESCE(tz_offset_minutes, -330) * interval '1 minute'))::date,
              updated_at = now()
        WHERE ($1::text IS NULL OR owner_oid = $1)
          AND recurrence = 'daily'
          AND (
            due_date IS NULL
            OR due_date < ((now() AT TIME ZONE 'UTC') - (COALESCE(tz_offset_minutes, -330) * interval '1 minute'))::date
          )
          AND (
            NOT is_completed
            OR completed_at IS NULL
            OR ((completed_at AT TIME ZONE 'UTC') - (COALESCE(tz_offset_minutes, -330) * interval '1 minute'))::date
               < ((now() AT TIME ZONE 'UTC') - (COALESCE(tz_offset_minutes, -330) * interval '1 minute'))::date
          )`,
      [recipientOid],
    );
  } catch {
    // Non-fatal in minimal test pools or before migration 033 applies
  }

  const [signalAlerts, personalAlerts, todoAlerts, lockAlerts, rfpAlerts] = await Promise.all([
    safeDueQuery(
      pool,
      `SELECT sc.owner_oid, 'followup_due'::text AS kind, 'cyber_incident'::text AS entity_type,
              sc.incident_id AS entity_id,
              ('Follow-up due: ' || ci.victim) AS title,
              'Scheduled incident reminder.'::text AS body,
              ('/cyber-incidents?id=' || sc.incident_id)::text AS link_url
         FROM saved_cyber_incidents sc
         JOIN cyber_incidents ci ON ci.id = sc.incident_id
         LEFT JOIN user_notification_prefs p ON p.owner_oid = sc.owner_oid
        WHERE ($1::text IS NULL OR sc.owner_oid = $1)
          AND sc.follow_up_at IS NOT NULL
          AND sc.follow_up_at <= now() + interval '24 hours'
          AND sc.follow_up_at >= now() - interval '7 days'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = sc.owner_oid
               AND tn.kind = 'followup_due'
               AND tn.entity_type = 'cyber_incident'
               AND tn.entity_id = sc.incident_id
               AND tn.created_at >= now() - interval '24 hours'
          )
       UNION ALL
       SELECT sp.owner_oid, 'followup_due'::text AS kind, 'linkedin_post'::text AS entity_type,
              sp.post_id AS entity_id,
              ('Follow-up due: ' || COALESCE(sp.post_payload->>'author', 'LinkedIn Post')) AS title,
              'Scheduled LinkedIn reminder.'::text AS body,
              '/social-intelligence'::text AS link_url
         FROM social_linkedin_saved_posts sp
         LEFT JOIN user_notification_prefs p ON p.owner_oid = sp.owner_oid
        WHERE ($1::text IS NULL OR sp.owner_oid = $1)
          AND sp.follow_up_at IS NOT NULL
          AND sp.follow_up_at <= now() + interval '24 hours'
          AND sp.follow_up_at >= now() - interval '7 days'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = sp.owner_oid
               AND tn.kind = 'followup_due'
               AND tn.entity_type = 'linkedin_post'
               AND tn.entity_id = sp.post_id
               AND tn.created_at >= now() - interval '24 hours'
          )
       UNION ALL
       SELECT sb.owner_oid, 'followup_due'::text AS kind, 'blog_article'::text AS entity_type,
              sb.article_id::text AS entity_id,
              ('Follow-up due: ' || COALESCE(ba.title, 'Saved Blog')) AS title,
              'Scheduled web intel reminder.'::text AS body,
              '/blog-intelligence'::text AS link_url
         FROM saved_blog_articles sb
         JOIN blog_articles ba ON ba.id = sb.article_id
         LEFT JOIN user_notification_prefs p ON p.owner_oid = sb.owner_oid
        WHERE ($1::text IS NULL OR sb.owner_oid = $1)
          AND sb.follow_up_at IS NOT NULL
          AND sb.follow_up_at <= now() + interval '24 hours'
          AND sb.follow_up_at >= now() - interval '7 days'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = sb.owner_oid
               AND tn.kind = 'followup_due'
               AND tn.entity_type = 'blog_article'
               AND tn.entity_id = sb.article_id::text
               AND tn.created_at >= now() - interval '24 hours'
          )
       UNION ALL
       SELECT hs.owner_oid, 'followup_due'::text AS kind, 'hiring_signal'::text AS entity_type,
              hs.signal_id::text AS entity_id,
              ('Follow-up due: ' || COALESCE(NULLIF(h.company_name, ''), NULLIF(h.matched_role_title, ''), 'Hiring Signal')) AS title,
              'Scheduled hiring signal reminder.'::text AS body,
              '/hiring-radar'::text AS link_url
         FROM hiring_saved_signals hs
         JOIN hiring_signals h ON h.id = hs.signal_id
         LEFT JOIN user_notification_prefs p ON p.owner_oid = hs.owner_oid
        WHERE ($1::text IS NULL OR hs.owner_oid = $1)
          AND hs.follow_up_at IS NOT NULL
          AND hs.follow_up_at <= now() + interval '24 hours'
          AND hs.follow_up_at >= now() - interval '7 days'
          AND h.deleted_at IS NULL
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = hs.owner_oid
               AND tn.kind = 'followup_due'
               AND tn.entity_type = 'hiring_signal'
               AND tn.entity_id = hs.signal_id::text
               AND tn.created_at >= now() - interval '24 hours'
          )
       LIMIT 40`,
      [recipientOid],
    ),
    safeDueQuery(
      pool,
      `SELECT pf.owner_oid, 'followup_due'::text AS kind, 'personal_follow_up'::text AS entity_type,
              pf.id::text AS entity_id,
              ('Follow-up due: ' || pf.title) AS title,
              COALESCE(NULLIF(pf.company, ''), 'Scheduled follow-up ending soon.') AS body,
              '/personal/follow-ups'::text AS link_url
         FROM personal_follow_ups pf
         LEFT JOIN user_notification_prefs p ON p.owner_oid = pf.owner_oid
        WHERE ($1::text IS NULL OR pf.owner_oid = $1)
          AND pf.status = 'open'
          AND pf.due_at <= now() + interval '24 hours'
          AND pf.due_at >= now() - interval '7 days'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = pf.owner_oid
               AND tn.kind = 'followup_due'
               AND tn.entity_type = 'personal_follow_up'
               AND tn.entity_id = pf.id::text
               AND tn.created_at >= now() - interval '24 hours'
          )
        LIMIT 30`,
      [recipientOid],
    ),
    safeDueQuery(
      pool,
      `SELECT pt.owner_oid, 'todo_due'::text AS kind, 'personal_todo'::text AS entity_type,
              (pt.id::text || ':' || COALESCE(pt.due_date::text, '') || COALESCE('@' || pt.due_time, '')) AS entity_id,
              (
                CASE
                  WHEN pt.due_time IS NOT NULL AND (
                    ((pt.due_date::text || ' ' || pt.due_time)::timestamp + (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute')) AT TIME ZONE 'UTC'
                  ) < now() THEN
                    CASE WHEN pt.recurrence = 'daily' THEN 'Daily task overdue: ' ELSE 'Task overdue: ' END
                  WHEN pt.due_time IS NOT NULL THEN
                    CASE
                      WHEN pt.recurrence = 'daily' THEN 'Daily task at ' || to_char((pt.due_date::text || ' ' || pt.due_time)::timestamp, 'FMHH12:MI AM') || ': '
                      ELSE 'Task due ' || to_char((pt.due_date::text || ' ' || pt.due_time)::timestamp, 'FMHH12:MI AM') || ': '
                    END
                  WHEN pt.due_date < ((now() AT TIME ZONE 'UTC') - (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute'))::date THEN
                    CASE WHEN pt.recurrence = 'daily' THEN 'Daily task overdue: ' ELSE 'Task overdue: ' END
                  WHEN pt.due_date = ((now() AT TIME ZONE 'UTC') - (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute'))::date THEN
                    CASE WHEN pt.recurrence = 'daily' THEN 'Daily task today: ' ELSE 'Task due today: ' END
                  ELSE 'Task due tomorrow: '
                END || pt.title
              ) AS title,
              COALESCE(
                NULLIF(pt.note, ''),
                CASE
                  WHEN pt.recurrence = 'daily' AND pt.due_time IS NOT NULL THEN
                    'Daily reminder scheduled for ' || to_char((pt.due_date::text || ' ' || pt.due_time)::timestamp, 'FMHH12:MI AM') || '.'
                  WHEN pt.recurrence = 'daily' THEN 'Daily to-do scheduled for today.'
                  WHEN pt.due_time IS NOT NULL THEN
                    'Scheduled for ' || to_char((pt.due_date::text || ' ' || pt.due_time)::timestamp, 'FMHH12:MI AM') || '.'
                  ELSE 'Personal to-do deadline approaching.'
                END
              ) AS body,
              '/personal/todos'::text AS link_url
         FROM personal_todos pt
         LEFT JOIN user_notification_prefs p ON p.owner_oid = pt.owner_oid
        WHERE ($1::text IS NULL OR pt.owner_oid = $1)
          AND pt.is_completed = false
          AND pt.due_date IS NOT NULL
          AND (
            (
              pt.due_time IS NOT NULL
              AND (
                ((pt.due_date::text || ' ' || pt.due_time)::timestamp + (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute')) AT TIME ZONE 'UTC'
              ) <= now() + interval '2 hours'
              AND (
                ((pt.due_date::text || ' ' || pt.due_time)::timestamp + (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute')) AT TIME ZONE 'UTC'
              ) >= now() - interval '7 days'
            )
            OR (
              pt.due_time IS NULL
              AND pt.due_date <= ((now() AT TIME ZONE 'UTC') - (COALESCE(pt.tz_offset_minutes, -330) * interval '1 minute'))::date
                + CASE WHEN pt.recurrence = 'daily' THEN 0 ELSE 1 END
            )
          )
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = pt.owner_oid
               AND tn.kind = 'todo_due'
               AND tn.entity_type = 'personal_todo'
               AND tn.entity_id = (pt.id::text || ':' || COALESCE(pt.due_date::text, '') || COALESCE('@' || pt.due_time, ''))
               AND tn.created_at >= now() - interval '24 hours'
          )
        LIMIT 30`,
      [recipientOid],
    ),
    safeDueQuery(
      pool,
      `SELECT l.claimed_by_oid AS owner_oid, 'claim_expiring'::text AS kind, 'outreach_lock'::text AS entity_type,
              l.id::text AS entity_id,
              ('Claim ending soon: ' || l.company_display) AS title,
              ('14d outreach lock (' || l.claim_status || ') expires within 48h.')::text AS body,
              '/personal/follow-ups'::text AS link_url
         FROM account_outreach_locks l
         LEFT JOIN user_notification_prefs p ON p.owner_oid = l.claimed_by_oid
        WHERE ($1::text IS NULL OR l.claimed_by_oid = $1)
          AND l.claim_status IN ('claimed', 'contacted', 'replied')
          AND l.cooldown_until <= now() + interval '48 hours'
          AND l.cooldown_until >= now() - interval '7 days'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = l.claimed_by_oid
               AND tn.kind = 'claim_expiring'
               AND tn.entity_type = 'outreach_lock'
               AND tn.entity_id = l.id::text
               AND tn.created_at >= now() - interval '24 hours'
          )
        LIMIT 30`,
      [recipientOid],
    ),
    safeDueQuery(
      pool,
      `SELECT u.entra_oid AS owner_oid, 'rfp_closing'::text AS kind, 'rfp_opportunity'::text AS entity_type,
              o.id::text AS entity_id,
              ('RFP closing soon: ' || o.buyer_org) AS title,
              o.opportunity_title AS body,
              '/rfp-radar'::text AS link_url
         FROM rfp_opportunities o
         JOIN app_users u ON u.active = true
         LEFT JOIN user_notification_prefs p ON p.owner_oid = u.entra_oid
        WHERE ($1::text IS NULL OR u.entra_oid = $1)
          AND o.is_bookmarked = true
          AND o.archived_at IS NULL
          AND o.portal_status NOT IN ('deadline_passed', 'cancelled')
          AND o.bid_deadline_utc IS NOT NULL
          AND o.bid_deadline_utc <= now() + interval '48 hours'
          AND o.bid_deadline_utc >= now() - interval '12 hours'
          AND COALESCE(p.follow_up_reminders, true) = true
          AND NOT EXISTS (
            SELECT 1 FROM team_notifications tn
             WHERE tn.recipient_oid = u.entra_oid
               AND tn.kind = 'rfp_closing'
               AND tn.entity_type = 'rfp_opportunity'
               AND tn.entity_id = o.id::text
               AND tn.created_at >= now() - interval '24 hours'
          )
        LIMIT 25`,
      [recipientOid],
    ),
  ]);

  const allAlerts = [...personalAlerts, ...todoAlerts, ...lockAlerts, ...rfpAlerts, ...signalAlerts];
  let sent = 0;

  for (const row of allAlerts) {
    await insertNotification(pool, {
      recipientOid: row.owner_oid,
      kind: row.kind,
      title: row.title,
      body: row.body,
      linkUrl: row.link_url,
      entityType: row.entity_type,
      entityId: row.entity_id,
    });
    sent++;
  }

  return { remindersSent: sent };
}

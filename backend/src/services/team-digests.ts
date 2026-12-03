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

export async function runFollowUpReminderSweeper(pool: Pool): Promise<{ remindersSent: number }> {
  let sent = 0;

  // Check due saved cyber incidents, social posts, and blog articles without duplicate notifications in last 24h
  const dueSaves = await pool.query<{
    owner_oid: string;
    entity_type: string;
    entity_id: string;
    label: string;
    link_url: string;
  }>(
    `SELECT sc.owner_oid, 'cyber_incident'::text AS entity_type, sc.incident_id AS entity_id,
            ci.victim AS label, '/cyber-incidents'::text AS link_url
       FROM saved_cyber_incidents sc
       JOIN cyber_incidents ci ON ci.id = sc.incident_id
       LEFT JOIN user_notification_prefs p ON p.owner_oid = sc.owner_oid
      WHERE sc.follow_up_at IS NOT NULL
        AND sc.follow_up_at <= now()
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
     SELECT sp.owner_oid, 'linkedin_post'::text AS entity_type, sp.post_id AS entity_id,
            COALESCE(sp.post_payload->>'author', 'LinkedIn Post') AS label, '/social-intelligence'::text AS link_url
       FROM social_linkedin_saved_posts sp
       LEFT JOIN user_notification_prefs p ON p.owner_oid = sp.owner_oid
      WHERE sp.follow_up_at IS NOT NULL
        AND sp.follow_up_at <= now()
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
     SELECT sb.owner_oid, 'blog_article'::text AS entity_type, sb.article_id::text AS entity_id,
            COALESCE(ba.title, 'Saved Blog') AS label, '/blog-intelligence'::text AS link_url
       FROM saved_blog_articles sb
       JOIN blog_articles ba ON ba.id = sb.article_id
       LEFT JOIN user_notification_prefs p ON p.owner_oid = sb.owner_oid
      WHERE sb.follow_up_at IS NOT NULL
        AND sb.follow_up_at <= now()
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
     LIMIT 60`,
  );

  for (const row of dueSaves.rows) {
    await insertNotification(pool, {
      recipientOid: row.owner_oid,
      kind: "followup_due",
      title: `Follow-up reminder: ${row.label.slice(0, 120)}`,
      body: "Scheduled follow-up date has arrived.",
      linkUrl: row.link_url,
      entityType: row.entity_type,
      entityId: row.entity_id,
    });
    sent++;
  }

  return { remindersSent: sent };
}

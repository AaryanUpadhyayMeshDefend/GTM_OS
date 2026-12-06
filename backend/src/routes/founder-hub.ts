import { randomUUID } from "node:crypto";
import {needsDraftReview,reviewEditedDraft} from "../lib/agents/review-edited-draft.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { assertRole, type ActorContext } from "../lib/team-rbac.js";
import { getTejasDraftReadiness } from "../lib/agents/draft-readiness.js";
import { modelFor } from "../lib/llm.js";
import { buildTejasFineTuneJsonl } from "../lib/training/finetune-pipeline.js";
import { enqueueLinkedInCorpusSync, enqueueFailedCorpusSyncResume, enqueueTejasStudioDraft, enqueueTejasStudioFormulaSelection, linkedinStudioDraftRequestSchema, linkedinFormulaSelectionSchema } from "../workers/linkedin-ingestion-worker.js";
import { FormulaChoiceSchema, resolveAngleById, resolveFormulaById } from "../lib/agents/linkedin-formulas.js";
import { buildBudgetedBrainContext, loadBrandBrain, SHARED_WORKSPACE_OID } from "../services/knowledge-brain.js";
import { getTejasStyleExamples } from "../lib/agents/tejas-memory.js";
import { queryUnifiedKnowledge } from "../services/super-knowledge.js";
import { chatWithLinkedInAssistant, type PostChatReference } from "../services/post-assistant.js";
const draftReviewSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["approved", "rejected"]),
  editedText: z.string().trim().max(3000).optional(),
  useAsStyle: z.boolean().optional(),
  feedback: z.string().trim().max(2000).optional(),
}).strict().superRefine((value, context) => {
  if (value.status === "approved" && !value.editedText) context.addIssue({ code: "custom", path: ["editedText"], message: "Approved drafts need final copy text." });
});


export async function handleFounderHub(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ownerOid: string,
  pool: Pool | undefined,
  boss: PgBoss | undefined,
  actor?: ActorContext,
) {
 const founderHubBase = "/api/founder-hub";
    if (request.method === "POST" && url.pathname === `${founderHubBase}/sync`) {
      if (!pool || !boss) throw new ApiError(503, "PostgreSQL, Apify, and the LinkedIn worker must be configured before starting a corpus sync.");
      try { return sendJson(response, 202, await enqueueLinkedInCorpusSync(boss, pool, ownerOid)); }
      catch (error) {
        const message = error instanceof Error ? error.message : "The LinkedIn corpus sync could not be queued.";
        throw new ApiError(message.includes("already queued or running") ? 409 : 503, message);
      }
    }
    if (request.method === "POST" && url.pathname === `${founderHubBase}/sync/resume`) {
      if (!pool || !boss) throw new ApiError(503, "PostgreSQL, Apify, and the LinkedIn worker must be configured before resuming a corpus sync.");
      try { return sendJson(response, 202, await enqueueFailedCorpusSyncResume(boss, pool, ownerOid)); }
      catch (error) {
        const message = error instanceof Error ? error.message : "The incomplete LinkedIn profiles could not be resumed.";
        throw new ApiError(message.includes("already queued or running") || message.includes("no failed") || message.includes("already complete") ? 409 : 503, message);
      }
    }
    if(request.method==="POST" && url.pathname===`${founderHubBase}/drafts/cancel`){
      if(!pool || !boss)throw new ApiError(503,"Draft worker unavailable.");
      const parsed=z.object({runId:z.string().uuid()}).strict().safeParse(await readJson(request));
      if(!parsed.success)throw new ApiError(400,"Choose a valid request.");
      const jobs=await pool.query("SELECT id,state FROM pgboss.job WHERE name='linkedin-founder-drafts' AND data->>'runId'=$1 AND data->>'ownerOid'=$2",[parsed.data.runId,ownerOid]);
      if(!jobs.rowCount)throw new ApiError(404,"Draft request not found.");
      if((await pool.query("SELECT 1 FROM generated_drafts WHERE run_id=$1 AND owner_oid=$2",[parsed.data.runId,ownerOid])).rowCount)throw new ApiError(409,"This draft is already ready. Open it in draft history.");
      await pool.query("INSERT INTO linkedin_cancelled_runs(run_id,owner_oid) VALUES($1,$2) ON CONFLICT DO NOTHING",[parsed.data.runId,ownerOid]);
      for(const job of jobs.rows)if(["created","active","retry"].includes(job.state))await boss.cancel("linkedin-founder-drafts",job.id);
      return sendJson(response,200,{cancelled:true});
    }
    if (request.method === "POST" && url.pathname === `${founderHubBase}/drafts/generate`) {
      const parsed = linkedinStudioDraftRequestSchema.safeParse(await readJson(request));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue.path.join(".");
        throw new ApiError(400, field ? `Check ${field}: ${issue.message}` : issue.message);
      }
      if (!pool || !boss) throw new ApiError(503, "The Tejas draft worker is not available; configure PostgreSQL and an AI provider, then restart the backend.");
      try { return sendJson(response, 202, await enqueueTejasStudioDraft(boss, pool, ownerOid, parsed.data)); }
      catch (error) {
        const message = error instanceof Error ? error.message : "The Tejas draft pipeline could not be queued.";
        throw new ApiError(message.includes("no longer available") ? 404 : 503, message);
      }
    }
    if (request.method === "POST" && url.pathname === `${founderHubBase}/drafts/select-formula`) {
      const parsed = linkedinFormulaSelectionSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "The selected writing formula is invalid.");
      if (!pool || !boss) throw new ApiError(503, "The Tejas draft worker is not available.");
      try { return sendJson(response, 202, await enqueueTejasStudioFormulaSelection(boss, pool, ownerOid, parsed.data)); }
      catch (error) {
        const message = error instanceof Error ? error.message : "The writing formula could not be selected.";
        const status = /not found|access denied/i.test(message) ? 404
          : /already selected|not offered|still being prepared|does not require/i.test(message) ? 409 : 503;
        throw new ApiError(status, message);
      }
    }
    if (request.method === "GET" && url.pathname === `${founderHubBase}/metrics`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to load Founder Hub metrics.");
      const authorProfileId = url.searchParams.get("authorProfileId") || null;
      const [corpus, profiles, draftReadiness, audit] = await Promise.all([
        pool.query<{ total: string }>("SELECT count(*)::text AS total FROM linkedin_posts_corpus"),
        pool.query<{ total: string }>("SELECT count(*)::text AS total FROM people_tracker_targets WHERE active=true"),
        getTejasDraftReadiness(pool, ownerOid, authorProfileId),
        pool.query<{ pass_rate: string | null }>(
          `SELECT round(100.0 * count(*) FILTER (WHERE output_summary->>'passed'='true') / NULLIF(count(*),0),1)::text AS pass_rate
           FROM agent_execution_logs WHERE agent_name='ComplianceAuditorAgent' AND retry_attempt=0 AND output_summary ? 'passed'`,
        ),
      ]);
      return sendJson(response, 200, {
        corpusPosts: Number(corpus.rows[0]?.total ?? 0),
        trackedProfiles: Number(profiles.rows[0]?.total ?? 0),
        founderPosts: draftReadiness.founderPosts,
        savedFounderPosts: draftReadiness.savedFounderPosts,
        savedKnowledgeChunks: draftReadiness.savedKnowledgeChunks,
        savedVoiceRuleChunks: draftReadiness.savedVoiceRuleChunks,
        retrievalMode: draftReadiness.retrievalMode,
        knowledgeChunks: draftReadiness.knowledgeChunks,
        voiceRuleChunks: draftReadiness.voiceRuleChunks,
        voiceModel: modelFor("voice"),
        approvedStyleEdits: Number((await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM generated_drafts WHERE (owner_oid=$1 OR COALESCE(visibility, 'team')='team') AND status='approved' AND use_as_style=true AND edited_text IS NOT NULL", [ownerOid])).rows[0]?.count ?? 0),
        learningMode: "retrieval",
        indexing: (await pool.query("SELECT count(*)::int AS pending,count(*) FILTER(WHERE last_error IS NOT NULL)::int AS retrying FROM linkedin_corpus_index_queue")).rows[0],
        embeddingConfigured: draftReadiness.embeddingConfigured,
        draftingConfigured: draftReadiness.draftingConfigured,
        draftingBlockers: draftReadiness.draftingBlockers,
        auditPassRate: audit.rows[0]?.pass_rate === null || audit.rows[0]?.pass_rate === undefined ? null : Number(audit.rows[0].pass_rate),
      });
    }
    if (request.method === "GET" && url.pathname === `${founderHubBase}/trace`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to load the agent trace.");
      const requestedRun = url.searchParams.get("runId");
      if (requestedRun && !z.string().uuid().safeParse(requestedRun).success) throw new ApiError(400, "Invalid draft run ID.");
      if(requestedRun && (await pool.query("SELECT 1 FROM linkedin_internal_runs WHERE run_id=$1",[requestedRun])).rowCount)return sendJson(response,200,{runId:requestedRun,entries:[],status:"internal_test"});
      const latest = await pool.query<{ run_id: string; state: string; created_at: Date }>(
        `SELECT run_id,state,created_at FROM (
          SELECT data->>'runId' AS run_id,state::text,created_on AS created_at FROM pgboss.job
           WHERE name='linkedin-founder-drafts' AND data->>'ownerOid'=$1
          UNION ALL
          SELECT run_id::text,'completed',max(created_at) FROM generated_drafts WHERE owner_oid=$1 GROUP BY run_id HAVING count(*)>=1
         ) runs WHERE NOT EXISTS(SELECT 1 FROM linkedin_internal_runs i WHERE i.run_id::text=runs.run_id) AND ($2::text IS NULL OR run_id=$2) ORDER BY created_at DESC LIMIT 1`, [ownerOid,requestedRun],
      );
      if (!latest.rows[0]) {
        if (requestedRun) throw new ApiError(404, "Draft run not found or access denied.");
        return sendJson(response, 200, { runId: null, entries: [],status:"idle",error:null });
      }
      const entries = await pool.query(
        `SELECT run_id::text AS run_id, agent_name, model_used, latency_ms, retry_attempt, status, output_summary, created_at
         FROM agent_execution_logs WHERE run_id=$1::uuid ORDER BY created_at, id`, [latest.rows[0].run_id],
      );
      const job = await pool.query<{ data: Record<string, unknown>; state: string;started_on:Date|null;start_after:Date;created_on:Date }>(
        `SELECT data,state,started_on,start_after,created_on FROM pgboss.job WHERE name='linkedin-founder-drafts' AND data->>'runId'=$1 AND data->>'ownerOid'=$2
         ORDER BY created_on DESC LIMIT 1`, [latest.rows[0].run_id, ownerOid],
      );
      const jobData = job.rows[0]?.data ?? {};
      const brain = await loadBrandBrain(pool, SHARED_WORKSPACE_OID, typeof jobData.authorProfileId === "string" ? jobData.authorProfileId : null).catch(() => null);
      const customFw = brain?.frameworks;
      const briefLog = entries.rows.find((entry) => entry.agent_name === "EditorialPlanner");
      const brief = (briefLog?.output_summary as Record<string, unknown> | undefined)?.editorialBrief as Record<string, unknown> | undefined;
      const rawChoices = z.array(FormulaChoiceSchema).min(2).max(3).safeParse(brief?.hook_formula_choices);
      const hookFormulaChoices = rawChoices.success ? rawChoices.data.map((choice) => ({ ...resolveFormulaById(choice.formula_id, customFw), whyItFits: choice.why_it_fits })) : [];
      const angle = brief?.founder_angle && typeof brief.founder_angle === "object" ? brief.founder_angle as { angle_id?: unknown; why_it_fits?: unknown } : null;
      const resolvedAngle = angle && typeof angle.angle_id === "string" ? resolveAngleById(angle.angle_id, customFw) : null;
      const founderAngle = resolvedAngle && typeof angle?.why_it_fits === "string"
        ? { ...resolvedAngle, whyItFits: angle.why_it_fits } : null;
      const selectedRow = await pool.query<{ result: { formulaId?: string } }>(
        `SELECT result FROM linkedin_draft_checkpoints WHERE run_id=$1::uuid AND step_key='studio-formula-selection' AND owner_oid=$2`,
        [latest.rows[0].run_id, ownerOid],
      );
      const selectedHookFormulaId = typeof jobData.selectedHookFormulaId === "string"
        ? jobData.selectedHookFormulaId : selectedRow.rows[0]?.result.formulaId ?? null;
      const latestState = job.rows[0]?.state ?? latest.rows[0].state;
      const hasDraft = await pool.query("SELECT 1 FROM generated_drafts WHERE owner_oid=$1 AND run_id=$2::uuid LIMIT 1", [ownerOid, latest.rows[0].run_id]);
      const awaitingFormula = jobData.studio === true && jobData.formulaSelectionRequired === true
        && !selectedHookFormulaId && latestState === "completed" && !hasDraft.rowCount && hookFormulaChoices.length >= 2;
      const failed = ["failed", "cancelled"].includes(latestState);
      const cancelled=(await pool.query("SELECT 1 FROM linkedin_cancelled_runs WHERE run_id=$1 AND owner_oid=$2",[latest.rows[0].run_id,ownerOid])).rowCount;
      const status = cancelled?"cancelled":hasDraft.rowCount?"completed":awaitingFormula ? "awaiting_formula_selection" : failed ? "failed" : latestState === "completed" ? "completed" : latestState === "active" ? "running" : "queued";
      return sendJson(response, 200, {
        runId: latest.rows[0].run_id, createdAt: latest.rows[0].created_at, entries: entries.rows, status,
        jobState:latestState,startedAt:job.rows[0]?.started_on??null,retryAt:latestState==="retry"?job.rows[0]?.start_after:null,lastUpdatedAt:entries.rows.at(-1)?.created_at??job.rows[0]?.created_on,hookFormulaChoices, founderAngle, selectedHookFormulaId, inputs: {selectedSavedPostIds:jobData.selectedSavedPostIds??[],userPrompt:jobData.userPrompt??"",editorialOptions:jobData.editorialOptions??{},handoffSessionId:jobData.handoffSessionId??null,authorProfileId:jobData.authorProfileId??null},
        error: cancelled?"Request cancelled.":failed ? "Draft generation failed. Review the pipeline trace and try again." : null,
      });
    }
    if (request.method === "GET" && url.pathname === `${founderHubBase}/approvals`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to load Tejas draft approvals.");
      const requestedRun = url.searchParams.get("runId");
      if (requestedRun && !z.string().uuid().safeParse(requestedRun).success) throw new ApiError(400, "Invalid draft run ID.");
      const result = await pool.query<{
        id: string; run_id: string; user_prompt:string; source_post_urn: string | null; variation_index: number; draft_text: string; edited_text: string | null; audited_text:string|null;
        evidence_score: number; audit_details: { evidenceScore?: number | null } | null; use_as_style: boolean; grounded_citations: unknown[]; inferred_claims_warning: Record<string, unknown> | null;
        status: string; approved_at: string | null; created_at: string; source_urns: string[]; source_urls: string[]; audit_feedback: string;
        owner_oid: string; visibility: string | null; author_name: string | null;
      }>(
        `SELECT gd.id::text, gd.run_id::text, gd.user_prompt, gd.source_post_urn, gd.variation_index, gd.draft_text, gd.edited_text, gd.audited_text, gd.evidence_score,
            gd.grounded_citations, gd.inferred_claims_warning, gd.status, gd.approved_at, gd.created_at, gd.source_urns, gd.source_urls, gd.audit_feedback, gd.audit_details, gd.use_as_style,
            gd.owner_oid, COALESCE(gd.visibility, 'team') AS visibility,
            COALESCE(NULLIF(u.display_name, ''), u.email, gd.owner_oid) AS author_name
         FROM generated_drafts gd
         LEFT JOIN app_users u ON u.entra_oid = gd.owner_oid
         WHERE (gd.owner_oid=$1 OR COALESCE(gd.visibility, 'team')='team')
           AND NOT EXISTS(SELECT 1 FROM linkedin_internal_runs i WHERE i.run_id=gd.run_id)
           AND ($2::uuid IS NULL OR gd.run_id=$2::uuid)
         ORDER BY gd.created_at DESC, gd.variation_index LIMIT 150`,
        [ownerOid,requestedRun],
      );
      const approvals = new Map<string, Record<string, unknown>>();
      for (const row of result.rows) {
        let approval = approvals.get(row.run_id);
        if (!approval) {
          approval = {
            run_id: row.run_id,
            title:(row.edited_text??row.draft_text).split(/\r?\n/)[0].slice(0,100),
            brief:row.user_prompt,
            source_urn: row.source_post_urn,
            source_urns: row.source_urns,
            source_urls: row.source_urls,
            grounded_evidence: row.grounded_citations,
            variations: [],
            evidence_score: Math.round(row.evidence_score * 100),
            inferred_claims_warning: row.inferred_claims_warning,
            audit_feedback: row.audit_feedback,
            status: row.status,
            created_at: row.created_at,
          };
          approvals.set(row.run_id, approval);
        }
        (approval.variations as unknown[]).push({
          id: row.id,
          variation: String.fromCharCode(64 + row.variation_index),
          hook: row.draft_text.split(/\r?\n/, 1)[0].slice(0, 300),
          text: row.draft_text,
          edited_text: row.edited_text,
          audited_text:row.audited_text??row.draft_text,
          status: row.status,
          approved_at: row.approved_at,
          evidence_score: row.audit_details?.evidenceScore === null ? null : Math.round(row.evidence_score*100),
          audit_details: row.audit_details,
          inferred_claims_warning: row.inferred_claims_warning,
          use_as_style: row.use_as_style,
        });
        if (row.inferred_claims_warning) approval.inferred_claims_warning = row.inferred_claims_warning;
        if (row.status === "flagged_warning") approval.status = "flagged_warning";
      }
      return sendJson(response, 200, { approvals: [...approvals.values()] });
    }
    if (request.method === "PATCH" && url.pathname === `${founderHubBase}/drafts`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to update approved drafts.");
      const parsed = draftReviewSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Draft review details are invalid.");
      const current=(await pool.query("SELECT *,xmin::text AS revision FROM generated_drafts WHERE id=$1 AND (owner_oid=$2 OR COALESCE(visibility,'team')='team')",[parsed.data.id,ownerOid])).rows[0];
      if(!current)throw new ApiError(404,"Draft not found or access denied.");
      const audit=parsed.data.status==="approved" && needsDraftReview(current,parsed.data.editedText!) ? await reviewEditedDraft(pool,current,parsed.data.editedText!,ownerOid):current.audit_details;
      const warning=audit?.passed?null:{spans:audit?.violations??[],evidence_score:audit?.evidenceScore??null};
      const updated = await pool.query(
        `UPDATE generated_drafts SET edited_text=CASE WHEN $2='approved' THEN $3 ELSE COALESCE($3,edited_text) END,
            status=$2, approved_at=CASE WHEN $2='approved' THEN now() ELSE NULL END,
            use_as_style=CASE WHEN $2='rejected' THEN false ELSE coalesce($5,use_as_style) END,
            audit_feedback=CASE WHEN $6::text IS NOT NULL THEN concat_ws(E'\n',nullif(audit_feedback,''),'User feedback: ' || $6) ELSE audit_feedback END
            ,audit_details=$7::jsonb,evidence_score=$8,inferred_claims_warning=$9::jsonb,audited_text=CASE WHEN $2='approved' THEN $3 ELSE audited_text END
          WHERE id=$1::uuid AND (owner_oid=$4 OR COALESCE(visibility,'team')='team') AND xmin::text=$10 RETURNING id::text, status, approved_at,use_as_style`,
        [parsed.data.id, parsed.data.status, parsed.data.editedText ?? null, ownerOid,parsed.data.useAsStyle ?? null,parsed.data.feedback || null,JSON.stringify(audit),audit?.evidenceScore??0,JSON.stringify(warning),current.revision],
      );
      if (!updated.rowCount) throw new ApiError(409, "This draft changed during review. Refresh it before approving.");
      return sendJson(response, 200, { draft: updated.rows[0] });
    }
    if (request.method === "GET" && url.pathname === `${founderHubBase}/market-briefs`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to load weekly market briefs.");
      const result = await pool.query(
        "SELECT week_start, seed_urn, brief, created_at FROM linkedin_weekly_market_briefs ORDER BY week_start DESC LIMIT 12",
      );
      return sendJson(response, 200, { briefs: result.rows });
    }
    if (request.method === "POST" && url.pathname === `${founderHubBase}/training-dataset`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to build the Tejas training dataset.");
      return sendJson(response, 200, await buildTejasFineTuneJsonl(pool,ownerOid));
    }

    if (request.method === "POST" && url.pathname === `${founderHubBase}/manual-drafts`) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to save LinkedIn drafts.");
      const manualDraftSchema = z.object({
        draftId: z.string().uuid().optional().nullable(),
        title: z.string().max(240).optional().default(""),
        text: z.string().trim().min(1, "Post text cannot be empty.").max(12000),
        authorProfileId: z.string().uuid().optional().nullable(),
        sourceUrns: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
        sourceUrls: z.array(z.string().trim().max(1000)).max(20).optional(),
        approve: z.boolean().optional().default(false),
        useAsStyle: z.boolean().optional().default(false),
      });
      const parsed = manualDraftSchema.safeParse(await readJson(request, 128_000));
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new ApiError(400, issue?.message || "Manual LinkedIn draft details are invalid.");
      }

      const data = parsed.data;
      if (data.approve && actor) {
        assertRole(actor, ["admin", "approver"], "Only admins or approvers can approve LinkedIn drafts directly.");
      }
      const nextStatus = data.approve ? "approved" : "pending_review";
      const nextTitle = data.title.trim() || data.text.split(/\r?\n/)[0]?.trim().slice(0, 120) || "LinkedIn Draft";
      const sourceUrns = Array.from(new Set(data.sourceUrns ?? []));
      const sourceUrls = Array.from(new Set((data.sourceUrls ?? []).filter(Boolean)));
      const hasSourcesField = Array.isArray(data.sourceUrns);

      if (data.draftId) {
        const updated = await pool.query<{
          id: string;
          run_id: string;
          user_prompt: string;
          edited_text: string | null;
          draft_text: string;
          status: string;
          use_as_style: boolean | null;
          author_profile_id: string | null;
          source_urns: string[] | null;
          source_urls: string[] | null;
          created_at: Date;
          approved_at: Date | null;
        }>(
          `UPDATE generated_drafts
           SET edited_text = $3,
               draft_text = CASE WHEN length(trim(draft_text)) = 0 THEN $3 ELSE draft_text END,
               user_prompt = $4,
               status = $5,
               approved_at = CASE WHEN $5 = 'approved' THEN COALESCE(approved_at, now()) ELSE NULL END,
               use_as_style = $6,
               author_profile_id = COALESCE($7::uuid, author_profile_id),
               source_urns = CASE WHEN $8::boolean THEN $9::text[] ELSE source_urns END,
               source_urls = CASE WHEN $8::boolean THEN $10::text[] ELSE source_urls END
           WHERE id = $1::uuid AND owner_oid = $2
           RETURNING id::text, run_id::text, user_prompt, edited_text, draft_text, status, use_as_style,
                     author_profile_id::text, source_urns, source_urls, created_at, approved_at`,
          [
            data.draftId,
            ownerOid,
            data.text,
            nextTitle,
            nextStatus,
            data.useAsStyle,
            data.authorProfileId ?? null,
            hasSourcesField,
            sourceUrns,
            sourceUrls,
          ],
        );
        if (!updated.rowCount) {
          throw new ApiError(404, "Draft not found or access denied.");
        }
        const row = updated.rows[0];
        return sendJson(response, 200, {
          ok: true,
          draft: {
            id: row.id,
            run_id: row.run_id,
            title: row.user_prompt,
            text: row.edited_text ?? row.draft_text,
            status: row.status,
            use_as_style: Boolean(row.use_as_style),
            author_profile_id: row.author_profile_id,
            source_urns: row.source_urns ?? [],
            source_urls: row.source_urls ?? [],
            created_at: row.created_at,
            approved_at: row.approved_at,
          },
        });
      }

      const draftId = randomUUID();
      const runId = randomUUID();
      const inserted = await pool.query<{
        id: string;
        run_id: string;
        user_prompt: string;
        edited_text: string | null;
        draft_text: string;
        status: string;
        use_as_style: boolean | null;
        author_profile_id: string | null;
        source_urns: string[] | null;
        source_urls: string[] | null;
        created_at: Date;
        approved_at: Date | null;
      }>(
        `INSERT INTO generated_drafts (
           id, run_id, source_post_urn, variation_index, draft_text, edited_text,
           evidence_score, grounded_citations, status, approved_at, owner_oid,
           source_urns, source_urls, audit_feedback, user_prompt, use_as_style, author_profile_id
         )
         VALUES (
           $1::uuid, $2::uuid, NULL, 1, $3, $3,
           1.0, '[]'::jsonb, $4, CASE WHEN $4 = 'approved' THEN now() ELSE NULL END, $5,
           $6::text[], $7::text[], '', $8, $9, $10::uuid
         )
         RETURNING id::text, run_id::text, user_prompt, edited_text, draft_text, status, use_as_style,
                   author_profile_id::text, source_urns, source_urls, created_at, approved_at`,
        [
          draftId,
          runId,
          data.text,
          nextStatus,
          ownerOid,
          sourceUrns,
          sourceUrls,
          nextTitle,
          data.useAsStyle,
          data.authorProfileId ?? null,
        ],
      );
      const row = inserted.rows[0];
      return sendJson(response, 201, {
        ok: true,
        draft: {
          id: row.id,
          run_id: row.run_id,
          title: row.user_prompt,
          text: row.edited_text ?? row.draft_text,
          status: row.status,
          use_as_style: Boolean(row.use_as_style),
          author_profile_id: row.author_profile_id,
          source_urns: row.source_urns ?? [],
          source_urls: row.source_urls ?? [],
          created_at: row.created_at,
          approved_at: row.approved_at,
        },
      });
    }

    if (request.method === "DELETE" && url.pathname.startsWith(`${founderHubBase}/manual-drafts/`)) {
      if (!pool) throw new ApiError(503, "PostgreSQL is required to delete LinkedIn drafts.");
      const rawId = url.pathname.slice(`${founderHubBase}/manual-drafts/`.length).trim();
      if (!z.string().uuid().safeParse(rawId).success) {
        throw new ApiError(400, "Invalid LinkedIn draft ID.");
      }
      const delRes = await pool.query<{ id: string }>(
        `DELETE FROM generated_drafts WHERE id = $1::uuid AND owner_oid = $2 RETURNING id::text`,
        [rawId, ownerOid],
      );
      if (!delRes.rowCount) {
        throw new ApiError(404, "Draft not found or access denied.");
      }
      return sendJson(response, 200, { ok: true, deletedId: delRes.rows[0].id });
    }

    if (request.method === "POST" && url.pathname === `${founderHubBase}/chat`) {
      const chatSchema = z.object({
        messages: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().trim().min(1).max(6000),
            }),
          )
          .min(1)
          .max(30),
        referencePostIds: z.array(z.string().min(1).max(300)).max(12).optional().default([]),
        referencePosts: z
          .array(
            z.object({
              id: z.string().min(1).max(300),
              author: z.string().nullish(),
              authorHeadline: z.string().nullish(),
              text: z.string(),
              postUrl: z.string().nullish(),
              keyword: z.string().nullish(),
              notes: z.string().nullish(),
            }),
          )
          .max(8)
          .optional()
          .default([]),
        authorProfileId: z.string().uuid().optional().nullable(),
        includeGlobalKnowledge: z.boolean().optional().default(true),
        currentDraft: z
          .object({
            title: z.string().nullish(),
            text: z.string().nullish(),
          })
          .optional(),
      });

      const parsed = chatSchema.safeParse(await readJson(request, 512_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid chat request.");
      }
      const { messages, referencePostIds, referencePosts, authorProfileId, includeGlobalKnowledge, currentDraft } =
        parsed.data;

      const refMap = new Map<string, PostChatReference>();
      if (pool && referencePostIds.length > 0) {
        try {
          const savedRows = await pool.query<{
            post_id: string;
            note: string;
            post_payload: Record<string, unknown> | null;
          }>(
            `SELECT DISTINCT ON (post_id) post_id, note, post_payload
             FROM social_linkedin_saved_posts
             WHERE (owner_oid = $1 OR COALESCE(visibility, 'team') = 'team') AND post_id = ANY($2::text[])
             ORDER BY post_id, (owner_oid = $1) DESC, saved_at DESC`,
            [ownerOid, referencePostIds],
          );
          for (const row of savedRows.rows) {
            const payload = row.post_payload ?? {};
            const text = typeof payload.text === "string" ? payload.text : "";
            if (!text.trim()) continue;
            refMap.set(row.post_id, {
              id: row.post_id,
              author: typeof payload.author === "string" ? payload.author : "LinkedIn member",
              authorHeadline: typeof payload.authorHeadline === "string" ? payload.authorHeadline : undefined,
              text,
              postUrl: typeof payload.postUrl === "string" ? payload.postUrl : undefined,
              keyword: typeof payload.keyword === "string" ? payload.keyword : undefined,
              notes: row.note || undefined,
            });
          }

          const missingAfterSaved = referencePostIds.filter((id) => !refMap.has(id));
          if (missingAfterSaved.length > 0) {
            const feedRows = await pool.query<{
              post_id: string;
              author: string;
              author_headline: string;
              post_text: string;
              post_url: string;
              keyword: string;
            }>(
              `SELECT post_id, author, author_headline, post_text, post_url, keyword
               FROM social_linkedin_posts
               WHERE post_id = ANY($1::text[])`,
              [missingAfterSaved],
            );
            for (const row of feedRows.rows) {
              if (!row.post_text.trim()) continue;
              refMap.set(row.post_id, {
                id: row.post_id,
                author: row.author || "LinkedIn member",
                authorHeadline: row.author_headline || undefined,
                text: row.post_text,
                postUrl: row.post_url || undefined,
                keyword: row.keyword || undefined,
              });
            }
          }

          const stillMissing = referencePostIds.filter((id) => !refMap.has(id));
          if (stillMissing.length > 0) {
            const peopleRows = await pool.query<{
              post_id: string;
              author_name: string;
              author_headline: string;
              text: string;
              post_url: string;
              topic: string;
            }>(
              `SELECT DISTINCT ON (post_id) post_id, author_name, author_headline, text, post_url, topic
               FROM people_tracker_posts
               WHERE post_id = ANY($1::text[])`,
              [stillMissing],
            );
            for (const row of peopleRows.rows) {
              if (!row.text.trim()) continue;
              refMap.set(row.post_id, {
                id: row.post_id,
                author: row.author_name || "LinkedIn member",
                authorHeadline: row.author_headline || undefined,
                text: row.text,
                postUrl: row.post_url || undefined,
                keyword: row.topic || undefined,
              });
            }
          }
        } catch {}
      }

      for (const inlineRef of referencePosts) {
        if (!refMap.has(inlineRef.id) && inlineRef.text.trim()) {
          refMap.set(inlineRef.id, {
            id: inlineRef.id,
            author: inlineRef.author || "LinkedIn member",
            authorHeadline: inlineRef.authorHeadline ?? undefined,
            text: inlineRef.text,
            postUrl: inlineRef.postUrl ?? undefined,
            keyword: inlineRef.keyword ?? undefined,
            notes: inlineRef.notes ?? undefined,
          });
        }
      }

      const orderedRefs: PostChatReference[] = [];
      for (const id of referencePostIds) {
        const hit = refMap.get(id);
        if (hit) orderedRefs.push(hit);
      }
      for (const [id, item] of refMap.entries()) {
        if (!referencePostIds.includes(id)) orderedRefs.push(item);
      }

      const lastUserQuery = [...messages].reverse().find((m) => m.role === "user")?.content || "";
      const [brain, budgeted, globalKnowledge] = await Promise.all([
        pool ? loadBrandBrain(pool, SHARED_WORKSPACE_OID, authorProfileId ?? null).catch(() => null) : Promise.resolve(null),
        pool
          ? buildBudgetedBrainContext(pool, SHARED_WORKSPACE_OID, lastUserQuery, {
              authorProfileId: authorProfileId ?? null,
              ragLimit: 4,
            }).catch(() => null)
          : Promise.resolve(null),
        includeGlobalKnowledge && pool
          ? queryUnifiedKnowledge(pool, ownerOid, lastUserQuery, {
              scopes: ["blogs", "created_blogs", "linkedin", "people", "founder_truth", "linkedin_drafts"],
              limit: 5,
              maxSnippetChars: 280,
            }).catch(() => [])
          : Promise.resolve([]),
      ]);

      const styleRaw = pool
        ? await getTejasStyleExamples(
            pool,
            null,
            ownerOid,
            lastUserQuery,
            brain?.activeAuthor.slug || "tejaspandit1",
            authorProfileId ?? brain?.activeAuthor.id ?? null,
          ).catch(() => null)
        : null;

      const styleExamples: Array<{ kind: "past_post" | "approved_edit"; text: string }> = [
        ...(styleRaw?.founder ?? []).slice(0, 2).map((ex) => ({ kind: "past_post" as const, text: ex.raw_text })),
        ...(styleRaw?.approved ?? []).slice(0, 2).map((ex) => ({ kind: "approved_edit" as const, text: ex.edited_text })),
      ];

      try {
        const chatRes = await chatWithLinkedInAssistant({
          messages,
          references: orderedRefs,
          globalKnowledge,
          currentDraft: currentDraft
            ? {
                title: currentDraft.title ?? undefined,
                text: currentDraft.text ?? undefined,
              }
            : undefined,
          brandConfig: brain
            ? {
                companyName: brain.brand.companyName,
                authorName: brain.activeAuthor.displayName,
                authorRole: brain.activeAuthor.roleTitle,
                positioningSummary: brain.brand.positioningSummary,
                voiceSummary: brain.activeAuthor.voiceSummary,
                maxPostChars: brain.rules.maxPostChars,
                bannedPhrases: brain.rules.bannedPhrases,
                preferredTerms: brain.rules.preferredTerms,
                requireClosingQuestion: brain.rules.requireClosingQuestion,
                allowQuestionHooks: brain.rules.allowQuestionHooks,
                brainContext: budgeted?.combinedPrompt,
                styleExamples,
              }
            : undefined,
        });
        return sendJson(response, 200, chatRes);
      } catch (err) {
        throw new ApiError(503, err instanceof Error ? err.message : "LinkedIn AI chat request failed.");
      }
    }

 return sendJson(response,404,{error:"Founder Hub route not found."});
}

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

type TrainingExample = { prompt: string; completion: string };

export async function buildTejasFineTuneJsonl(pool: Pool, ownerOid: string) {
  const approvedEdits = await pool.query<{ prompt: string; completion: string }>(
      `SELECT coalesce(nullif(draft.user_prompt,''),'Write a LinkedIn post in Tejas Pandit''s voice about this source context.') ||
                E'\nSource context: ' || coalesce(nullif(draft.selected_context::text,'[]'),corpus.raw_text,array_to_string(draft.source_urls,E'\n'),'') AS prompt,
              draft.edited_text AS completion
       FROM generated_drafts draft
       LEFT JOIN linkedin_posts_corpus corpus ON corpus.urn=draft.source_post_urn
       WHERE draft.status='approved' AND draft.use_as_style=true AND draft.edited_text IS NOT NULL
         AND draft.owner_oid=$1 AND length(trim(draft.edited_text))>=40`, [ownerOid],
    );

  const examples: TrainingExample[] = [
    ...approvedEdits.rows.map(({ prompt, completion }) => ({ prompt: prompt.trim(), completion: completion.trim() })),
  ];
  if (!examples.length) throw new Error("Approve a draft and explicitly enable it as a writing example before exporting a training dataset.");

  const jobId = randomUUID();
  const baseModel = process.env.TEJAS_FINE_TUNED_MODEL_ID || process.env.LLM_VOICE_MODEL || "gemini-3.5-flash-lite";
  const unique = [...new Map(examples.map((example) => [example.completion,example])).values()];
  const jsonl = unique.map(({ prompt, completion }) => JSON.stringify({
    messages: [
      { role: "system", content: "Write accurate LinkedIn posts in Tejas Pandit's approved voice. Preserve the author's meaning and never invent facts." },
      { role: "user", content: prompt },
      { role: "assistant", content: completion },
    ],
  })).join("\n") + "\n";

  return { jobId, baseModel, datasetSize: unique.length, jsonl };
}

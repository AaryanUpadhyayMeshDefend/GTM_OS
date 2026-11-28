# LinkedIn editorial system

## Runtime boundaries

- `src/server.ts`: startup, authentication, legacy search/session endpoints, and route dispatch.
- `src/http/json.ts`: bounded JSON body parsing, API errors and JSON responses.
- `src/routes/founder-hub.ts`: authenticated Studio, approval, trace, corpus and training dataset endpoints.
- `src/services/people-tracker.ts`: tracked profiles, capped collection, normalization, relevance filtering and collection status.
- `src/services/post-feed.ts`: database feed searches, exclusions and result counts.
- `src/lib/social-normalization.ts`, `src/lib/search-filters.ts`, `src/types/`: shared DTOs and parsing.
- `src/workers/linkedin-ingestion-worker.ts`: durable ingestion and drafting queue jobs.

## Draft generation

The Studio request includes saved post IDs, a custom prompt and validated editorial options. The worker resolves saved IDs using the authenticated owner's records. Legacy requests remain supported. One draft is the default; three different angles are optional.

The four graph nodes are composed in `src/lib/agents/linkedin-graph.ts`; node implementations live in separate modules:

1. `trend-synthesizer.ts`: retrieves relevant market discussions and recent approved history; creates a structured editorial brief, then an original angle. The assigning editor call appears as `EditorialPlanner` in the trace.
2. `evidence-grounder.ts`: retrieves internal evidence and records exact supporting quotations with source IDs and verification scope. A public LinkedIn publication establishes attribution, not independent truth of its claims.
3. `tejas-voice.ts`: receives the brief, angle and evidence, genuine founder style examples, opted-in approved writing and before/after edits. Raw selected reference posts are not supplied as a rewriting template. Publication-only fallback quotations are excluded from the writer packet.
4. `compliance-auditor.ts`: reviews factual support, complete text coverage, historical repetition, voice, specificity, reader value and user instructions. A deterministic check also flags twelve-word reference overlap and prohibited company mentions. Failed variations are rewritten up to twice; successful variations remain locked. Unresolved drafts are saved with review warnings.

`pipeline-state.ts`, `pipeline-services.ts`, `editorial.ts` and `draft-quality.ts` contain the state, service contracts, strict schemas and reusable validation. `draft-store.ts` atomically saves one or three variations without overwriting approved or rejected decisions. Owner-scoped checkpoints preserve completed paid steps on job retries.

## Learning and evidence

`LINKEDIN_RETRIEVAL_MODE=text` uses PostgreSQL full-text ranking for market discussions, evidence, founder style and repetition checks. It requires no embedding API calls; ingestion stores posts without creating new vectors. Existing vectors are preserved. Text retrieval has weaker synonym matching than vector search. Set the mode to `vector` only after embedding access and re-indexing are available. Checkpoints are separated by retrieval mode. The same citation validation, owner restrictions and auditor gates apply in both modes.

Market posts supply research; verified MeshDefend documents supply company facts; historical Tejas posts supply context and repetition history; approved edits explicitly enabled as writing examples supply positive style memory. Legacy founder prose and voice rules are not used as quality templates; editorial standards define the initial voice. Rejected draft feedback informs future briefs. Export includes only explicitly opted-in approved writing. Edits are retrieved on future runs. This does not continuously update model weights; dataset export and fine-tuning remain separate processes.

Web research is enabled by default using the configured OpenAI drafting model and Responses web_search (one search budget per run). Cited findings supplement stored corpus and feeds; citation-free or failed research stops the run. Sources are displayed in Studio. Users can disable research for evergreen writing. Research memos are model syntheses, not original-page quotations. Factual review and writing review are fallible model judgements, not a guarantee. Publishing remains manual copy only.

## Checks

Run `npm run build` and `npm test` from `backend`; run `npm run build` and `npm run test:studio` from `dashboard`. Graph tests use mocked providers and database queries to cover one/three drafts, correction limits, warnings, completed-step reuse, writer context boundaries and editorial review. They do not measure live prose quality or API availability.

Writing review requires all seven explicit judgements (argument, reader gain, development, precision, flow, natural voice, audience fit). Any failed dimension creates a correction violation independently of factual support. Missing judgements fail schema validation. The stored audit includes the qualitative reasons, shown in Studio and draft history. These judgements are fallible editorial assessments, not engagement scores.

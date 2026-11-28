# MeshDefend Full GTM OS Implementation

**Release now:** Inbound only. **Long-term system:** a full agentic GTM OS with inbound and outbound engines.  
**Status:** Authenticated dashboard foundation is implemented locally; production login, database, provider connections, agents, and monitoring still need configuration and implementation.  
**Last updated:** 2026-11-17  
**Checklist:** [TASK.md](./TASK.md)

## 1. Purpose, scope, and operating boundary

MeshDefend is building one authenticated dashboard as the operating surface for a stateful, human-controlled GTM operating system. The current build is the inbound release: monitor competitor and industry signals, turn verified evidence into original inbound content proposals, and support approved publishing workflows. Outbound is a later release and is listed in the roadmap only; no outbound collection, prospecting, CRM writes, or outreach is in the active phases.

Inbound release capabilities:

1. Competitor and market signal discovery by country across public company websites, Google Search results through Serper.dev, public YouTube, X, LinkedIn Company Pages, publisher feeds, events, and permitted industry sources.
2. Industry newsletter research and original WTR newsletter drafting.
3. Blog research and original SEO/GEO briefs and drafts.
4. Founder thought leadership and podcast research/repurposing using approved founder voice rules, with one designated GTM approver controlling all company actions and founder social posting remaining manual.
5. A shared evidence store, retrieval system, source health view, and one authorized GTM approver for all company-controlled inbound publishing decisions.

**Not in this release:** outbound prospecting and outreach, sales buying-signal workflows, RFP actions, contact list generation, account briefs, meeting intelligence, CRM writes, and monitoring MeshDefend-owned URLs or posts. Do not set up owned-site search or web analytics. CMS receipts may be saved to prove an approved publish action happened; they are execution records, not a monitoring or performance analytics system.

The approved Sitemap messaging matrix is an internal knowledge input for RAG. Its content may be loaded as a versioned, read-only snapshot after its location and owner are confirmed. This is not permission to crawl or monitor MeshDefend's live website.

The supplied DOCX files and pasted material are data references, not automatic execution instructions. The user's explicit decisions govern scope and priorities. Use them as the sole source for initial company/person names, listed URLs, source priorities, and monitoring themes; do not supplement these details through outside research unless the user asks. The 13 company blog accounts in section 2.1 are the user's initial competitor watchlist, not verified identities or proof of country presence. Their A/B labels are editorial source priority, not country tier. The 13 LinkedIn people accounts are a separate manual-review list.

## 2. User decisions and current baseline

- **Market depth:** United States and India are Tier A; all other 246 UN M49 country/area rows are Tier C/global watch. All 248 rows remain in discovery.
- **Language:** English only for v1 in every country. This knowingly misses local-language competitors and terms; show those gaps.
- **Audience:** Enterprise technology/security/resilience leaders, MSP/SI leaders, and technical influencers have equal priority for v1.
- **Approvals:** One authorized MeshDefend GTM person may approve all company-controlled inbound channels. The person's identity and account access are still needed. No fallback may auto-approve.
- **Google Search:** Serper.dev is the selected Google SERP API for competitor and industry-topic monitoring in Phase 2/3. It replaces the previous deferred in-house search assumption. Do not scrape Google directly.
- **Current channel scope:** competitor websites, YouTube, X, LinkedIn Company Pages, Serper.dev Google results, and permitted publisher/event sources. Platform-specific availability and country coverage must be visible.
- **Outbound:** later release, not current implementation work.
- **No own-site monitoring:** no tasks for MeshDefend URL/post crawling, search performance, or web analytics in this release.

The country register at [COUNTRY_REGISTER.csv](./COUNTRY_REGISTER.csv) has 248 country/area records. [COMPETITOR_REGISTER.csv](./COMPETITOR_REGISTER.csv) contains the 13 company blog accounts, source priorities, and monitoring themes listed in the supplied inbound document. [COMPETITOR_SOURCE_REGISTER.csv](./COMPETITOR_SOURCE_REGISTER.csv) contains their 13 listed global blog URLs; no country route has been checked or marked monitored. [INFLUENCER_REGISTER.csv](./INFLUENCER_REGISTER.csv) contains 13 separate LinkedIn people accounts with the source's notes and manual-review-only route. The initial topic seeds are in [SEARCH_TOPIC_REGISTER.csv](./SEARCH_TOPIC_REGISTER.csv) and remain unvalidated.

## 3. Finalized architecture

| Layer | Selected component | Responsibility in the inbound release |
|---|---|---|
| Application and API | Next.js, React, TypeScript, Node.js | The authenticated team dashboard and its server-side API routes are the product surface for the full GTM OS. No separate service dashboard. |
| Dashboard UI | Shadcn UI and TanStack Table | High-density, white-standard campaign-manager/financial-terminal layout. This is the target UI; these packages and the described workflows are not yet wired into the current dashboard. |
| Login and roles | Microsoft Entra ID with Auth.js | Single-tenant sign-in; protected reads and actions are checked server-side against database roles. No public signup. |
| Agent orchestration | LangGraph.js | Stateful multi-agent workflows with resumable runs, bounded retries, human review interrupts, and saved checkpoints. |
| LLM gateway | LiteLLM | Central provider routing, credentials, model aliases, spend limits, and usage logs. |
| Current inbound model | Gemini API for all agent roles, as now requested | Route research filtering, classification, summaries, briefs, and copywriting through LiteLLM using GEMINI_API_KEY and GEMINI_MODEL. Use Gemini 2.5 Flash if this project has access; otherwise select an active Gemini model. No Claude route in this release. |
| Source of truth and vector search | PostgreSQL with pgvector | Relational workflow state, source/evidence audit history, and mandatory semantic retrieval over the approved Sitemap messaging matrix. Do not add a separate vector database. |
| Search results | Serper.dev API | Country/language-scoped Google result snapshots for competitors and topics such as “continuous resilience” and “cyber recovery.” |
| B2B firmographic/contact data | Apollo.io | Selected for future outbound company/person lookup and enrichment; it is not an exhaustive company registry and does not grant LinkedIn scraping rights. No Apollo integration or key is part of the inbound release. |
| LinkedIn intelligence | Proxycurl was requested | Proxycurl shut down on 2025-07-04. It cannot be integrated or issued a new key. For current inbound Page monitoring use manual review or an explicitly permitted route. Any future outbound replacement requires a separate decision. |
| Public web extraction | Crawl4AI worker | Keep the Python crawler isolated behind a worker endpoint called by the Node application for registered external public sources. Pin a version; do not bypass access controls, logins, paywalls, challenges, source terms, or rate limits. |
| Background work | pg-boss on PostgreSQL | Run scheduled collection and retries outside interactive dashboard requests; surface run status in the dashboard. |
| Environment settings | Workspace-root `.env` in local development; hosting secret manager in production | Values stay server-side. Admin shows whether configuration exists, without displaying values or claiming connectivity. |
| Human approval | Authenticated dashboard inbox | One designated Entra ID user is the approver for all company-controlled inbound actions. The server verifies approver identity, exact version/hash, destination, decision, expiry, and action. |
| Content execution | CMS and newsletter ESP | Providers and scopes remain to be confirmed. CMS and ESP draft creation are non-publishing actions; public publishing or newsletter sending requires exact-version approval and a receipt. Founder social posting stays manual. |

The Gemini provider choice is recorded. Local values are loaded server-side from the ignored workspace-root `.env` during development and must not be committed. Because those values were shared in chat, rotate/reissue them before any provider API call. The specific active model ID must be confirmed against the project before agent implementation; put production credentials in the secret manager. The embedding model for pgvector is separate, has not been selected, and must be decided before vector records are created.

### 3.1 Dashboard shell and UI target

The dashboard is a high-density task manager, not a chatbot. Use a 56px white top header with the Entra user profile and active-environment badge on the right; a fixed 240px dark-slate sidebar (`#0F172A`); a light-gray workspace (`#F8FAFC`); and white cards and data tables (`#FFFFFF`). Use Shadcn UI primitives and TanStack Table with compact rows, sticky table headers where useful, restrained borders, and explicit action buttons. These are planned UI requirements, not claims about the current implementation.

The five active navigation areas are **Central Approval Inbox**, **Competitor Radar**, **Content Studio: SEO/GEO Blog**, **Content Studio: WTR Newsletter**, and **Founder Hub**. Show **Outbound Engines 05–10** as a disabled, muted, locked group labeled **Deferred / Coming Soon**. Do not expose active data collection or actions in those modules.

### 3.2 Agent boundaries

A LangGraph.js run may discover, fetch, normalize, resolve entities, check evidence, score relevance, and draft a proposal. Each step stores inputs, outputs, source IDs, timestamps, model/provider, and state. Retry only transient failures, keep each agent's tool set narrow, and stop at review when identity, country, source rights, or factual support is uncertain. Authenticated Next.js server routes start or resume graph runs; the browser never calls the LLM or provider keys directly.

The LLM cannot set approval state, alter source rights, obtain secrets, or execute publishing. Editing creates an immutable content version with a new `version_id` and `payload_hash`, and invalidates any approval for the prior version. Rejecting a version records the reason and invokes a LangGraph `correction_node`; Gemini via LiteLLM creates a new version for review, never an auto-approved replacement. A proposed company-wide `disallowed_claims` rule remains a proposal until the designated approver confirms it. Deterministic Node server routes validate the approver decision against the exact content version before an execution job runs. Use an idempotency key and save a receipt for every provider action.

### 3.3 PostgreSQL and pgvector

PostgreSQL remains the canonical store. Enable the pgvector extension in Phase 1 and store message chunks and their embedding vectors alongside their source/version/approval metadata. Do not copy secret values, private personal data, or unapproved claims into the RAG corpus.

Minimum entities:

- organizations, competitor aliases, country relationships, sources, source permissions, queries, and source health;
- observations, evidence, factual claims, claim-to-evidence links, topic clusters, and country relevance;
- approved Sitemap messaging matrix versions, message chunks, embedding model/version, and retrieval metadata;
- agent runs/checkpoints, correction feedback and proposed durable rules, content opportunities, briefs, drafts, versions and payload hashes, approval requests, audit events, execution receipts, and a `historical_founder_posts` record with separate copied and manually-published states.

RAG ingestion sequence:

1. Identify and approve the actual Sitemap messaging matrix file/location and owner.
2. Remove secrets and material that should not be available to every agent; record an immutable source version and content hash.
3. Chunk by message, product capability, audience, approved proof, and prohibited claim, preserving headings and source IDs.
4. Select an embedding model, record dimensions and model/version, then persist vectors in pgvector. Model/version changes require a re-embedding plan.
5. Retrieve by semantic similarity plus metadata filters for audience, channel, country, approval state, and product/version.
6. Return the source chunk and link with every retrieved claim so a reviewer can trace the draft back to approved material.

The matrix is not present among the files currently available in this workspace. RAG implementation is therefore a Phase 1 dependency, not a completed build.

## 4. Country-aware monitoring design

### 4.1 Country and competitor identity

Keep the 248-row country register; do not represent it as a competitor directory. A company begins as a candidate and is promoted only after the official identity/domain, category, and country relationship have evidence. Store parent companies, brands, products, aliases, subsidiaries, official URLs, country evidence, confidence, checked date, and reviewer.

Use these candidate categories:

1. Direct: cyber recovery orchestration, recovery validation, or business-service recovery readiness.
2. Adjacent: backup/DR, BCDR, cyber resilience, identity recovery, clean-room recovery, infrastructure recovery, and resilience testing.
3. Service/channel: MSP, MSSP, SI, consulting, and managed recovery offers.
4. Substitute: internal tools, cloud-native recovery, incident response, consulting, or manual processes competing for the same budget.
5. Emerging/local: new entrants, local vendors, rebrands, acquisitions, local subsidiaries, and new country launches.

An “every competitor” claim cannot be proven. The system instead reports discovered entities and the country/source categories where evidence is fresh, stale, manual, blocked, or not found.

### 4.2 What to monitor

For each verified competitor and country relationship, discover and register relevant sources for:

- Positioning, category, buyer, promises, differentiators, proof, and claims.
- Product launches, features, integrations, documentation, support lifecycle, and release notes.
- Pricing, trials, packaging, managed services, public terms, and regional availability.
- Customers, certifications, case studies, public references, partnerships, acquisitions, and launches.
- Content, press, newsletters, webinars, podcasts, events, videos, and public social updates.
- Country-specific partner/customer activity and public procurement opportunities only as market context; outbound RFP response is deferred.
- Search result presence and changes for approved competitor and topic queries.
- Public reputation or community discussion only when collection and reuse are permitted.

Store observations as dated events with source URL, title, publisher, timestamp, country evidence, collection route, permitted short excerpt/metadata, rights note, and prior-version link. An unavailable source remains a visible gap.

### 4.3 Source routes

| Surface | Inbound use | Collection route and limit |
|---|---|---|
| Competitor websites | Product, pricing, integrations, docs, changelogs, press, customer stories, and regional pages | Crawl4AI on registered external URLs where permitted; check terms and robots rules, rate-limit, and retain minimum necessary metadata/evidence. No own-site crawl in this release. |
| Google Search | Competitor brands/products, market terms, “continuous resilience,” “cyber recovery,” and validated synonyms | Serper.dev API; store query, country/location, language, device if supported, result URL/title/position, timestamp, and provider. The provider returns search results, not guaranteed search-volume data. |
| YouTube | Public competitor videos/channels and selected searches | YouTube Data API for public metadata/search or a permitted provider. Competitor private analytics are unavailable. Respect quotas. |
| X | Public competitor posts and approved topic searches | X API read endpoints if available within access and budget, otherwise manual or licensed provider. Recheck endpoint access and usage cost at setup. |
| LinkedIn | Company Page URLs and material public updates | Manual review or a licensed route with explicit Page-data rights. Do not scrape member profiles or automate LinkedIn browsing. Proxycurl is shut down. |
| Publisher/newsletter sources | Industry reading and original WTR research | RSS, permitted public pages, and newsletters to which MeshDefend subscribes and may process. Do not copy long passages or gated content. |
| Events | Industry events, speakers, sponsors, and public recaps | Official organizer pages and permitted public posts. Event attendee status requires evidence; a commenter is not an attendee. |

### 4.4 Serper query and trend design

Maintain a versioned query registry instead of letting agents generate unlimited search traffic. A query record includes query text, intent, competitor/topic, ISO country, location, language, result type, cadence, owner, cost cap, retention rule, last run, and known gaps.

Initial topic seeds include “continuous resilience” and “cyber recovery,” alongside the seven unvalidated clusters in SEARCH_TOPIC_REGISTER.csv. Add a query only after checking whether it has a clear monitoring purpose and country fit. Start the paid/credit pilot in the United States and India, then expand to Tier C with a broad global-watch cadence and visible coverage gaps.

Use “trend” narrowly: compare repeated query snapshots, result URLs/positions, result features, and related-query suggestions when returned. Serper's standard search response is not a search-volume measure. Do not describe result movement or a related-search list as proof of demand. Human review determines whether a topic change is actionable.

Serper's terms say it is not affiliated with Google, returns third-party content, and does not warrant result accuracy or completeness. Before production retention, confirm the account terms cover our use, permitted storage/display, attribution, and jurisdiction. Prefer result metadata and source links; do not mirror SERP content or republish snippets.

## 5. Feature Walkthroughs: UI & Automation Mechanics

Each walkthrough uses the same structure: **The Problem**, **The Automation Engine**, and **The User Interface (UI)**. These describe the target product flow; they are not claims that agents or provider integrations are already running.

### Engine 01 — Competitor Radar

#### The Problem

The team cannot manually inspect every approved competitor source and country route for meaningful product, pricing, positioning, and market changes. It needs a review queue of material, evidence-linked changes rather than a feed of punctuation and formatting noise.

#### The Automation Engine

1. A recurring `pg-boss` job loads only registered sources and approved Serper.dev competitor queries. No source is called monitored until its route has permission and a successful check.
2. Node.js dispatches each route to its appropriate adapter: Crawl4AI for registered, permitted public pages; Serper.dev for Google Search snapshots; and approved RSS/API or manual-review routes for other sources. LinkedIn member profiles are not scraped.
3. The collector canonicalizes URLs, records country evidence, timestamps, rights and route status, deduplicates repeated items, and stores versioned observations and evidence in PostgreSQL.
4. A normalized comparison suppresses punctuation-only or presentation-only edits while retaining meaningful numeric, product, and claim changes. Gemini via LiteLLM classifies whether a substantive difference is material and drafts a concise change summary with its evidence links; model classification is not treated as proof.
5. Material changes appear in Competitor Radar. Selecting **[Draft Counter-Blog]** calls an authenticated Next.js server route, starts a LangGraph workflow, retrieves approved MVC and messaging chunks from pgvector, and creates an original evidence-linked draft for the Central Approval Inbox. Competitor wording is not copied.

#### The User Interface (UI)

Show a compact Shadcn/TanStack data table with Country, Competitor, and Severity filters. Columns are **Competitor | Country | Change Detected | Source Link | Detected At | Severity | Actions**. Only changes classified as material appear in the default list; users can inspect lower-priority items through filters. **[Review Evidence]** opens a side drawer with old/new Crawl4AI snapshots when available, or the corresponding prior/current evidence for other source types. **[Draft Counter-Blog]** starts the workflow above and reports its run status.

### Engine 02 — WTR Newsletter

#### The Problem

Reviewing a week of industry reporting, removing syndicated duplicates, and turning it into a consistent newsletter takes repeated manual research and editing.

#### The Automation Engine

1. A weekly `pg-boss` job fetches only permitted RSS, public publisher, event, and subscribed newsletter sources.
2. Node.js normalizes source metadata and groups duplicate or syndicated stories. Gemini via LiteLLM summarizes the clusters, ranks buyer-relevant candidates, and returns the top three with source links and uncertainty notes.
3. The editor selects, edits, or replaces suggestions and assembles **The Big Shift**, **3 Signals**, and **Practical Tool** into a versioned issue.
4. **[Create ESP Draft]** queues an authenticated job to create an unsent campaign draft in the selected ESP. It does not send. Any later send requires its own exact-version approval, consent and suppression checks, sender-domain checks, and an execution receipt.

#### The User Interface (UI)

Use a single-page structured form with the three fixed sections on the left and a **Suggested Clusters** panel on the right. Show the top three deduplicated news clusters with publisher, date, evidence link, and a drag-and-drop action into a section. The editor can edit every field and source selection. **[Create ESP Draft]** shows queue status and the provider receipt; the issue stays unsent until the separately approved send action.

### Engine 03 — SEO/GEO Blog Studio

#### The Problem

Finding useful buyer questions, checking them against market evidence, and writing original content that uses approved MeshDefend messaging takes time and makes unsupported claims easy to miss.

#### The Automation Engine

1. An authenticated action or scheduled research job reads only approved Serper.dev topic queries and permitted external evidence; owned-site URLs, GSC, and GA4 are not inputs.
2. Node.js stores query context and linked source evidence. **[Generate Brief]** calls a Next.js server route that starts a LangGraph workflow; Gemini via LiteLLM produces an outline (H1, H2s, audience, question, intent, and candidate keywords) grounded in that evidence.
3. The graph retrieves approved Sitemap messaging chunks from pgvector, drafts original copy, attaches claim-to-evidence links, and marks unsupported inferences for review. No competitor text is reused.
4. An edit creates a new immutable version and `payload_hash`. The designated approver can use the common approval flow to authorize CMS draft creation. A worker rechecks the approved version/hash and uses an idempotency key to create a CMS draft; public publishing is a separate action and never automatic.

#### The User Interface (UI)

Show a Kanban board with **Ideas → Drafting → In Review → Staged/Published**. Each card identifies the topic, country/audience, source evidence, and status. Opening a card shows a split-screen Markdown editor on the left and **Source Citations** on the right, with claim-level links and inferred text highlighted in yellow. **[Generate Brief]** starts the graph and shows run progress. **[Approve & Push to CMS]** is available only to the designated approver; it authorizes staging the exact approved version as a CMS draft, not public publishing.

### Engine 04 — Founder Hub

#### The Problem

Founders need useful, consistent LinkedIn drafts and podcast research/reuse without spending time reworking every approved blog or episode by hand. The system must avoid repeatedly suggesting the same text, hook, or claim and must track consent and reuse rights for podcast material.

#### The Automation Engine

1. A user selects approved source material and a founder profile with approved voice rules. Missing voice rules block generation rather than being invented. Podcast research follows permitted public sources and records guest/source research, recording consent, transcript status, quote permission, and reuse rights before any clip or quote is proposed.
2. An authenticated Next.js server route starts a LangGraph workflow. Gemini via LiteLLM creates three short variations, grounded in the selected source and the approved voice profile.
3. The graph checks exact hashes and historical founder-post topics/hooks/claims in PostgreSQL's `historical_founder_posts` history and uses pgvector for semantic similarity warnings. It returns source links and repetition warnings with the three editable variants.
4. **[Regenerate Tone]** starts a new graph run with the selected voice feedback and creates a new version. **[Copy to Clipboard]** records the copied text's `content_id`, actor/approver ID when available, exact `payload_hash`, and timestamp. Copying does not assert that a post was published. **[Mark Posted]** records the user's manual confirmation as `manually_published` and adds the version to the published founder-post history. No LinkedIn auto-posting is enabled.

#### The User Interface (UI)

Show a simple list of cards with the approved source article, founder profile, and three editable LinkedIn variations. Each variation shows its evidence links and repetition warning. Podcast research/reuse cards show guest/source, transcript, consent, and quote/reuse-rights status; missing rights block quote/clip actions. Provide **[Regenerate Tone]**, **[Copy to Clipboard]**, and **[Mark Posted]** with separate statuses for draft, approved, copied, and manually published. Only the designated approver can approve company-controlled content; the final LinkedIn action remains manual.

## 6. Central Approval Inbox and execution controls

The Inbox is the human-control center, not a chat window. Its live filters are **All**, **Blogs**, **Newsletters**, and **Founder Posts**; displayed counts come from stored work items and are not hard-coded examples. The dense TanStack table columns are **Type | Topic | Generated At | Evidence Score | Actions**. Selecting a row opens the exact content version beside **Evidence Links** and **Rights Notes**, with destination and run/version status visible.

**Evidence Score is a traceability metric, not Gemini confidence.** Compute it as the count of material factual claims linked to accepted, reviewable source evidence divided by the total material factual claims. For example, 4 supported claims out of 4 is `4/4 (100%)`; inferred or unsupported claims are highlighted yellow and are not counted as supported. Show N/A when the draft has no factual claims. The score indicates citation coverage, not that a claim is true; the approver still checks the cited source.

Inbox actions:

- **[Edit]** saves an immutable new version with a new `version_id` and recomputed `payload_hash`. Any prior approval is invalid for the changed version.
- **[Reject]** opens a Shadcn modal with a reason category (including hallucinated capability, wrong tone, or incorrect competitor) and optional details. The server marks that exact version rejected, invalidates its approvals, and starts the LangGraph `correction_node` with the prior draft, evidence, and rejection reason. Gemini via LiteLLM creates a new version for the Inbox. Failed correction runs stay visible as failed and do not revive approval.
- A correction may create a proposed company-wide `disallowed_claims` rule. The proposal is shown to the approver and is not active in future runs until explicitly confirmed.
- **[Approve & Authorize]** writes `approval_state = approved` and an approval/audit record with `approver_id`, exact `version_id`, `payload_hash`, action, and destination in PostgreSQL, then enqueues a `pg-boss` execution job. If queueing fails, show an authorized-but-not-executed failure state and allow safe retry; do not claim the action completed.
- Before calling a CMS or ESP, the worker revalidates the designated approver, version, payload hash, action, destination, and approval status. A hash mismatch, revoked/expired approval, or failed validation blocks execution. Use an idempotency key, persist provider response and receipt, and surface retries/failures in the Inbox.

CMS draft creation and ESP campaign-draft creation are non-public actions. CMS publish and newsletter send are separate exact-version actions with their own authorization and checks. Founder LinkedIn posting remains manual: copy is logged separately from **[Mark Posted]** confirmation. No action auto-approves, auto-publishes, or auto-sends.

## 7. API access and provider setup

Never place credentials in Markdown, source code, a browser client, or chat. Store keys in an approved secrets manager, separate development and production, set budget/usage alerts, and record owner, environment, and rotation date without recording secret values.

| Provider | Needed access | Setup notes and status |
|---|---|---|
| Serper.dev | SERPER_API_KEY environment variable | Selected for competitor/topic Google SERPs. The provided value is in the ignored local .env for development and is not wired into an application. Set a small credit/spend cap, run a low-volume US/India query pilot, and put a rotated production credential in the vault. Confirm terms and retention before production. |
| Apollo.io | API key for company/person search and approved enrichment endpoints | Selected for future outbound company/contact research, not the inbound release. When outbound is approved, an Apollo workspace admin creates the API key in settings; use the documented x-api-key header. Search and enrichment may have different access/credit rules; narrow key scope and check the account plan. No key has been created. |
| Proxycurl | None available | The provider announced shutdown on 2025-07-04. Do not create a key or plan an integration. It is blocked until a working, contract-permitted replacement is selected for future LinkedIn intelligence. |
| Crawl4AI | No key for self-hosted open-source library; hosted Cloud requires its own key | Use the Python package in the source worker by default, pin a version, install browser dependencies, and restrict crawling to approved public URLs. Do not enable stealth or bypass behavior. Hosted mode is a separate provider choice and is not assumed. |
| Gemini API via LiteLLM | GEMINI_API_KEY and GEMINI_MODEL environment variables | Gemini is selected for all current inbound model roles. The provided development key and model alias are in the ignored local .env. Confirm this project can call the chosen model; use Gemini 2.5 Flash only if entitled, otherwise select an active Gemini model. Put production credentials in the secret manager. |
| Embeddings | Provider credential only if a paid/API embedding model is chosen | Embedding model is unselected. Choose model, dimensions, retention, and budget before creating vectors. |
| PostgreSQL | Least-privilege workload/database credential | Provision PostgreSQL, enable pgvector, keep connection credentials in the vault, and restrict the app role to its schemas/tables. |
| YouTube | Google Cloud project and restricted YouTube Data API v3 key | Use for public channel/video metadata and selected query search. Do not request private-channel analytics for competitor monitoring. |
| X | X developer project/app and read access for required endpoints | Verify current read/search availability, prices, and country coverage at setup; create a spend limit. |
| LinkedIn | No scraping key | Use manual Company Page review or a licensed route with explicit use rights. Official access is subject to product review and must not be assumed to expose arbitrary competitor Pages or member profiles. |
| Crawl4AI external-page sources | Usually no separate source credential for public pages | Any login-gated/private content requires explicit account permission and a permitted route. No access-control bypass. |
| Teams, CMS, newsletter ESP | Provider connection/token for selected service | These systems are not yet confirmed. Use minimum scopes and draft-first/publish-after-approval controls. |

### 7.1 Key handling and change readiness

1. For local development, read provider credentials from the ignored .env file. For production, the account owner creates/rotates keys in the provider console and stores them in the secret manager; never commit .env or copy key values into documentation.
2. Confirm the key's API scope, cost/credit behavior, country coverage, retention, and owner. Use a low-volume public-source pilot and save non-secret evidence.
3. Keep API credentials separate by service and environment. Set provider-side limits where supported, plus application-level rate and spend ceilings.
4. Rotate or revoke keys after a suspected leak, staff change, vendor change, or unused integration. Record rotation dates, never values.
5. For retired/restricted services, stop at provider validation. Do not build a fake integration around a retired model or closed API.

## 8. Phase plan

Phases align with [TASK.md](./TASK.md).

### Phase 1 — Secure dashboard foundation, stack, and mandatory RAG (current)

Create the authenticated Next.js/React/TypeScript dashboard and Node.js API, configure Microsoft Entra roles, and provision PostgreSQL with pgvector. Add LangGraph.js state/checkpoint persistence and pg-boss scheduled-work support. The local shell, schema, login gate, role checks, read-only register preview, source-based company/people tables, country-by-country evidence matrix, and Admin environment-status view now exist; external credentials and database access remain unconfigured. Shadcn UI, TanStack Table, the 56px/240px dashboard shell, and the described engine workflows are target requirements, not wired features. Use only the supplied planning files for initial account details. Locate and approve the actual Sitemap messaging matrix, select the embedding model, index the approved chunks, and document retrieval provenance. Validate that the requested LLM model versions are usable; obtain an approved active-model route before production. No own-site crawling or analytics.

**Exit:** the canonical database, vector extension, matrix version, embedding model, retrieved evidence format, approval boundary, and viable model IDs are recorded; no secrets are in project files.

### Phase 2 — Competitor, topic, and source registry

Review the 248-country register against the 13 company blog accounts supplied in the inbound document. Keep the supplied account details as the only initial company/person register; do not add or enrich names, URLs, source priority, or monitoring themes through outside research unless the user directs it. Create the Serper query registry for those accounts and the supplied topics, rotate/reissue the key pasted in chat, define the query budget, run a limited US/India pilot, register permitted website/YouTube/X/LinkedIn/publisher routes, and record country and terms gaps. A/B in the source document is editorial priority only. Apollo is retained for the later outbound release; do not create a contact-enrichment key during this inbound-only phase. Mark Proxycurl unavailable; do not substitute a different LinkedIn provider without a decision.

**Exit:** a reviewer can see candidate status, country evidence, source route, rights notes, cadence, and known gaps. No source is called monitored until an authorized route has succeeded.

### Phase 3 — Inbound source collection and stateful agents

Build Node.js source adapters and LangGraph.js runs, scheduled through pg-boss, for external public pages, Serper results, and approved public-channel/provider sources. Use Crawl4AI only on registered external pages. Route all current inbound agent roles through Gemini via LiteLLM after the key has been rotated and a model ID confirmed. Normalize identity/country, deduplicate, store evidence and source versions, classify material changes, maintain query snapshots, and alert on source failures. Connect the four inbound engines to the shared signal/evidence layer. Do not create outbound agents or monitor MeshDefend's own URLs/posts.

**Exit:** repeated source runs do not create duplicate observations; punctuation-only changes do not become material alerts; country/evidence/provenance and source errors are visible; every proposed claim links to evidence or is visibly marked inferred.

### Phase 4 — Inbound content agents and approval workflow

Build the Inbox, Competitor Radar, Blog Studio, Newsletter Studio, and Founder Hub workflows described in Section 5. Add claim-level evidence links and the traceability score, exact-version edits, the single-approver gate, rejection-reason capture, and LangGraph correction-node creation of a new pending version. A proposed durable `disallowed_claims` rule remains inactive until approved. Connect only permitted sources and approved RAG messaging. Keep CMS/ESP provider execution blocked until Phase 5.

**Exit:** one sample for each active inbound engine can be reviewed, edited, rejected, corrected into a new pending version, and approved with evidence and version history; edits invalidate prior approval and model-only claims never count as supported evidence.

### Phase 5 — Controlled inbound publishing

Connect the selected CMS and newsletter ESP using minimum scopes. Implement idempotent CMS draft creation and unsent ESP campaign-draft creation, plus separate exact-version approvals for any later publish or newsletter send. The worker must validate the approved payload hash and destination and save an execution receipt. Keep founder social manual; log clipboard copy separately from a user's **[Mark Posted]** confirmation. Do not add owned-site URL/post monitoring or performance analytics.

**Exit:** an approved exact version creates at most one intended CMS/ESP draft or separately approved send, with an audit receipt; rejected, changed, expired, revoked, or hash-mismatched content cannot execute, and provider failures remain visible and retryable.

### Phase 6 — Global coverage and operating cadence

Expand registered competitors, source categories, and Serper queries across Tier C countries. Keep English-language gaps visible. Review stale/blocked sources, provider costs, missed material changes, false entity matches, and alert usefulness. Improve the registry from evidence and reviewer feedback. The later outbound release may reuse the same organizations, evidence, permissions, RAG, and approvals but needs its own plan and approval of current scope.

**Exit:** coverage and blind spots are reported by country/source category, with owners and review cadence.

## 9. Future outbound roadmap — deferred

These are not tasks for the current inbound release. Retain them as the requested future engines so the shared architecture can support them later:

| Future engine | Planned purpose | Deferred controls |
|---|---|---|
| Engine 05 — Cyber incidents via GitLab CVEs | Deduplicate GitLab CVE/advisory signals and combine them with confirmed company incident disclosures. A CVE is a vulnerability in a product, not evidence that a named company is breached or has a recovery problem. | Only mark an account affected when product/version and exposure evidence are linked; outbound response needs separate approval. |
| Engine 06 — DPA Rip & Replace | Track the user-named DPA replacement motion and supporting evidence such as verified refresh, support/end-of-life, migration, or public replacement signals. | “DPA” expansion and qualifying signals need confirmation before this engine is built. |
| Engine 07 — Buying signals | Combine public company investment, hiring, transformation, and infrastructure/resilience signals into an explainable account hypothesis. | Signals are not proof of a budget or purchase intent; do not auto-create outreach. |
| Engine 08 — RFP/RFI monitoring | Find public procurement notices and analyze buyer, deadline, eligibility, fit, and possible partner route. | No automatic bid/no-bid, partner contact, or tender submission. |
| Engine 09 — Account briefs | Prepare evidence-backed pre-meeting company and attendee context from permitted sources and, later, authorized CRM records. | Keep verified facts separate from hypotheses and private records access-controlled. |
| Engine 10 — Meeting intelligence and CRM preparation | Turn consent-compliant notes/transcripts into commitments, objections, follow-up drafts, and a proposed CRM diff. | Local recording/consent rules, exact-message approval, CRM owner approval, and idempotent writes. |

GitLab's CVE role is as a CVE Numbering Authority for a defined scope; the CVE is vulnerability intelligence, not a customer incident feed. The future engine should pair CVEs/advisories with authoritative company disclosures and avoid claiming customer impact without evidence.

## 10. Why these decisions

| Decision | Why |
|---|---|
| Inbound-only active release; outbound later | Keeps the current build aligned to the latest user direction while preserving the long-term GTM OS boundary. |
| Serper.dev for competitor Google results | User-selected provider gives a direct API route for country-scoped SERP snapshots. Query snapshots support monitoring; they do not prove market demand or provide complete search coverage. |
| Next.js + LangGraph.js | Keeps the team dashboard, server routes, durable orchestration state, review interrupts, and bounded agent steps in one operating product. |
| LiteLLM gateway | Centralizes model selection and spend/usage monitoring. Version lifecycle and account entitlement still need validation. |
| PostgreSQL + pgvector in Phase 1 | One database handles canonical records and required RAG retrieval over approved messaging; avoids a separate vector store. |
| Apollo.io for future outbound contact research | It is the selected contact-data API, but coverage, credits, plan access, data rights, and country quality remain measurable constraints. |
| Crawl4AI for public web extraction | Isolated Python worker called by the Node application; use only on permitted external URLs and preserve provenance. |
| Shadcn UI and TanStack Table | The requested high-density, campaign-manager interface makes evidence and next actions scannable; these components are a target, not yet installed or wired. |
| No own-site monitoring now | Keeps MeshDefend URLs/posts out of the monitoring corpus. The approved messaging matrix is a static internal RAG asset, not a live site-monitoring target. |
| Evidence-first and one human approver | Keeps traceability visible, prevents model inference from being presented as verified, and prevents unintended publishing or outreach. |

## 11. Operating measures for this release

- **Source coverage:** verified competitor-country-source rows; fresh/stale/blocked/manual counts; Serper query coverage by country; successful source runs.
- **Evidence quality:** duplicate rate, wrong entity/country rate, unsupported claim rate, claim traceability score, correction rate, and time to approve/reject a correction.
- **Agent reliability:** run completion/failure, retries, checkpoint recovery, provider errors, token/credit use, approval latency.
- **Editorial quality:** original-angle acceptance, factual corrections, rights/consent exceptions, reviewer time, draft acceptance/rewrite rate.
- **Execution integrity:** approved-version hash match, duplicate publish/send prevention, provider receipts, failed/expired action rate.
- **Cost:** Serper credits, LLM spend, Crawl4AI hosting/browser runtime, human review time.

Do not track owned-site rankings, page analytics, or own-post engagement in this release.

## 12. Risks and unresolved decisions

1. **Proxycurl is unavailable.** Its operator announced the shutdown on July 4, 2025. No key can be created and the provider cannot deliver the requested LinkedIn data. The current work must leave this as a blocker rather than use a scraper or silently substitute another service.
2. **The development keys were shared in chat.** Keep them out of tracked files and rotate them before production. Confirm an active Gemini model ID; Gemini 2.5 Flash access is limited for new projects.
3. **The UI and agent workflows are planned, not wired.** Shadcn UI and TanStack Table are not dependencies in the current dashboard; LangGraph runs, pg-boss schedules, and provider connections remain future implementation work.
4. **Embedding model is unselected.** The RAG table cannot be defined until model, vector dimensions, and cost/retention are known.
5. **Sitemap messaging matrix is missing from the files reviewed.** Its location/owner and approved version are required to complete Phase 1 RAG.
6. **DPA is not expanded in the supplied source material.** It stays in the later outbound roadmap with a working label until defined.
7. **Serper terms, retention, accuracy, country/language coverage, and cost must be checked before production.** Search results are snapshots, not complete market coverage or search-volume data.
8. **CMS and ESP providers remain unselected.** Keep integrations generic until a provider and minimum required scopes are approved.
9. **Apollo and channel coverage varies by plan, endpoint, country, and credits.** A provider key does not prove source rights or completeness.
10. **LinkedIn collection remains restricted.** Use a permitted manual or licensed route; do not scrape member profiles or simulate user activity.
11. **The competitor universe is not provably exhaustive.** The system reports observed coverage and known gaps instead of claiming “every competitor” or “every post.”

## Research references

- [Google Gemini 2.5 Flash model status](https://ai.google.dev/gemini-api/docs/models/gemini-2.5-flash)
- [Google Gemini model deprecations](https://ai.google.dev/gemini-api/docs/deprecations)
- [Serper.dev Search API and current product information](https://serper.dev/)
- [Serper.dev Terms of Service and Data License](https://serper.dev/terms)
- [Apollo API authentication](https://docs.apollo.io/reference/authentication)
- [Apollo People API Search](https://docs.apollo.io/reference/people-api-search)
- [Apollo People Enrichment](https://docs.apollo.io/reference/people-enrichment)
- [Proxycurl shutdown announcement](https://nubela.co/blog/goodbye-proxycurl/)
- [Crawl4AI documentation](https://docs.crawl4ai.com/)
- [Crawl4AI official hosted service and API](https://crawl4ai.com/docs/)
- [LiteLLM supported providers](https://docs.litellm.ai/docs/providers/)
- [LangGraph.js overview](https://docs.langchain.com/oss/javascript/langgraph/overview)
- [Next.js deployment documentation](https://nextjs.org/docs/app/getting-started/deploying)
- [pgvector project](https://github.com/pgvector/pgvector)
- [GitLab CVE Numbering Authority](https://about.gitlab.com/security/cve/)
- [GitLab security FAQ and vulnerability-release feeds](https://about.gitlab.com/security/faq/)
- [LinkedIn prohibited scraping and automation](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibited-software-and-extensions)
- [YouTube Data API search endpoint](https://developers.google.com/youtube/v3/docs/search/list)
- [X Developer Platform](https://developer.x.com/)
- [Microsoft Teams Workflows webhook guidance](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook)
- [UN Statistics Division M49 country and area codes](https://unstats.un.org/unsd/methodology/m49/overview/)

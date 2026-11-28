# LinkedIn Skills integration

The original MIT repository lives in `../vendor/linkedin-skills`. `UPSTREAM.json`
records the imported commit. Skill instructions, references, Python clients,
scripts and license are retained. The application adapter is outside that copy.

Open `/social-intelligence/create-post` for the single writing and approval
Studio. `/social-intelligence/tools` contains the auxiliary skill workspaces;
its Post Writer entry opens that same Studio. Voice & Corpus remains at
`/social-intelligence/create-post?view=voice`.

The backend loads the original SKILL.md, root rules, private Voice Profile and
Story Bank. Skills request other original reference documents on demand. The
configured voice model follows those instructions, including interviews and
angle/formula choices. This is skill execution with retrieval, not fine-tuning.
All conversations, proposed actions and private memory are stored in PostgreSQL.
Auxiliary tools hand writing briefs to Studio; they do not create a second draft
store. The shared graph selects the angle/formula, grounds facts, writes and
audits the post, then saves to `generated_drafts` for manual approval and copying.
Approved Story Bank entries are available to both planning and evidence review;
the filled Voice Profile guides both the writer and reviewer. Private stories
remain owner-scoped and do not independently verify company performance claims.
Memory edits use optimistic versions and preserve previous content. Sending new
instructions supersedes pending actions. Existing stored posts are reused before
an Apify detail fetch unless a fresh fetch is explicitly requested.

## Python setup

From `backend`:

```powershell
python -m venv .venv-linkedin-skills
.\.venv-linkedin-skills\Scripts\python.exe -m pip install -r ..\vendor\linkedin-skills\requirements.txt
```

On Linux use `.venv-linkedin-skills/bin/python`. The adapter discovers this
environment automatically. Override with `LINKEDIN_SKILLS_PYTHON` when needed.
No arbitrary model-generated Python or shell commands are executed. Only
allowlisted original library functions are reachable through the JSON bridge.

## Connections

- Apify reads: existing `APIFY_API_TOKEN` (mapped to the repo's `APIFY_TOKEN`).
- Images, image sets, refinement, quote cards: `PIXFARO_API_KEY` or `PIXFARO_TOKEN`.
- Publishing, scheduling, cancellation, comments, replies, reactions and reshares:
  `PUBLORA_API_KEY`, `LINKEDIN_PLATFORM_ID`, and
  `LINKEDIN_SKILLS_ALLOW_PUBLISH=true`. Default remains manual copy.
- Detectors: original provider environment variables documented in the vendored
  detector script; Copyleaks also needs `COPYLEAKS_EMAIL`.

Every remote request and memory change appears as an exact approval action.
Approval inserts a no-retry job and atomically consumes the pending action.
The UI never receives credentials. No paid run is needed for offline checks.
Missing keys do not simulate provider results: the skill can ask for pasted
material, return a manual image prompt, or prepare copy for manual posting.

Thread Monitor and Engager Analytics execute on request; no unattended scheduler
or automated commenting is enabled. Detector services are best-effort upstream
integrations and do not establish that a post was written by AI.

Checks: `npm test` and
`node --import tsx --test src/lib/skills/skills.test.ts` in `backend`.

## Draft consistency

Each drafting run preserves a private snapshot of its selected posts, original
handoff conversation, knowledge sources and versioned memory. Resuming formula
selection uses that snapshot. Studio submits current inputs when selecting a
formula; changes require preparing new choices. Displayed choices are the same
validated choices used by the worker.

Approving changed copy reviews that exact text against its evidence before
saving the new audit. Concurrent changes return a conflict rather than
silently replacing another review. Unsaved edits hide the old audit score.
User-approved experiences are labelled separately and cannot independently
support product/customer/performance claims.

Text-only auxiliary tools load a checked-in upstream tool catalogue and do not
start Python. Python is used only for an approved integration action. Responses
and their proposed action batches are committed together; worker output is bound
to the active job ID so an expired request cannot replace a newer conversation.

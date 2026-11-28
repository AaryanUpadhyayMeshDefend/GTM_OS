# MeshDefend GTM OS

The GTM OS is one authenticated dashboard for the MeshDefend sales/GTM team. Inbound engines 01–04 are the active release. Outbound engines 05–10 are shown in the dashboard roadmap for later; no outbound collection or outreach runs in this release.

## Local dashboard and LinkedIn search backend

Requirements: Node.js 20.9+ and npm. Install each app once, then run both services in separate terminals:

```powershell
cd dashboard
npm install
npm run dev -- --hostname 127.0.0.1
```

```powershell
cd backend
npm install
npm run dev
```

Both services read the workspace-root `.env` during local development. Create it from the root `.env.example` if needed. The app does not send secrets to the browser. The Admin → Team & settings screen shows required variable names and whether values are present; it does not verify provider connectivity.

For local preview without Microsoft Entra, set `LOCAL_DASHBOARD_PREVIEW=true`. The Social Intelligence feed still requires PostgreSQL because its search reads the shared collected-post database. Searching from that page does not start an Apify run. The daily collector is disabled until `SOCIAL_AUTO_SCAN_ENABLED=true`; keep it disabled until the selected public-post Actor has passed a capped pilot and its provider cost is accepted.

## Enable team sign-in

1. Create a single-tenant Microsoft Entra app registration for the MeshDefend organization.
2. Add this local redirect URI: `http://localhost:3000/api/auth/callback/microsoft-entra-id`.
3. Define and assign the `GTM OS Access` app role to approved MeshDefend users/groups. The sign-in callback rejects identities without this role and the expected tenant ID.
4. Set `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`, and `AUTH_SECRET` in the root `.env`. Set `BOOTSTRAP_ADMIN_OID` and the one `APPROVER_ENTRA_OID` to immutable Entra object IDs.
5. Provision Supabase PostgreSQL with the pgvector extension. Set `DATABASE_URL`, `DATABASE_SSL=true`, and `DATABASE_SSL_CA_FILE` to the downloaded Supabase CA certificate path in root `.env`, then run from `dashboard`:

   ```powershell
   npm run db:migrate
   npm run db:seed
   ```

   The seed imports the planning registers and creates every current competitor-candidate × country pair as unreviewed. Empty source rows are not marked as monitored.

The admin and approver identities, tenant, database URL, hosting target, and approved Sitemap messaging matrix still need to be supplied/configured. The Apify token provided in chat is stored only in the ignored local `.env`; rotate it before production and keep production credentials in the hosting secret manager.

## Current implementation boundary

### LinkedIn drafting and writing memory

Create Post Studio retrieves relevant collected posts, Tejas-authored examples, and source-backed evidence. This is retrieval-based writing, not continuous model fine-tuning. Approval saves the final copy; only the separate **Use as a future writing example** checkbox opts that copy into style retrieval and JSONL exports.

Each variation has its own evidence review. Factual passages require source quotations, while purely editorial advice has no numerical evidence score. Passed variations stay locked during correction. Completed graph steps are checkpointed in PostgreSQL, and all three variations save atomically. Publishing remains manual copy only.

Daily collection queues raw posts for indexing before relevance filtering. Indexing retries use saved data rather than another Apify scrape. Existing Social Intelligence and People Tracker rows can be queued for repair from `backend` with `node --env-file=../.env --import tsx scripts/repair-ai-memory.ts --drain`. The scheduled index worker processes the same durable queue once a minute. A collection that reaches its result budget before the date cutoff reports `CAP_REACHED` rather than claiming completion.

Social Intelligence and People Tracker read PostgreSQL; searching does not start paid scraping. The separate Node backend runs optional keyword and profile collection schedules through pg-boss. Configure schedules and collection budgets explicitly, and keep the separate profile-corpus Apify schedule disabled while People Tracker collection is enabled to avoid duplicate scraping. Create Post Studio and Voice & Corpus are subviews of Social Intelligence. Other publishing and outbound integrations remain disabled.

Schema files are versioned by content hash under a PostgreSQL startup lock. Unchanged files are skipped; transient deadlocks retry with rollback. Structured model responses receive one bounded validation correction, and token usage is logged for successful and rejected responses. Repetition checks compare against historical founder/approved posts, while alternate variations within the same request can express the same core angle.

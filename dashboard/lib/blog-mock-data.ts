import type { BlogArticle, BlogSource, BlogDraft, WTRNewsletter } from "./blog-types";

export const mockBlogSources: BlogSource[] = [
  {
    id: "src-001",
    created_by_oid: "admin",
    name: "Rubrik Engineering & Security Blog",
    website_url: "https://www.rubrik.com/blog",
    feed_url: "https://www.rubrik.com/blog/feed",
    feed_type: "rss",
    category: "competitor",
    favicon_url: "https://www.google.com/s2/favicons?domain=rubrik.com&sz=64",
    is_active: true,
    scrape_cadence_hours: 12,
    store_full_text: true,
    access_policy: "public_fair_use",
    last_synced_at: new Date(Date.now() - 3600_000 * 2).toISOString(),
    last_status: "success",
    last_error: null,
    article_count: 48,
    created_at: new Date(Date.now() - 86400_000 * 30).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "src-002",
    created_by_oid: "admin",
    name: "Cohesity Data Security Insights",
    website_url: "https://www.cohesity.com/blogs",
    feed_url: "https://www.cohesity.com/blogs/feed",
    feed_type: "rss",
    category: "competitor",
    favicon_url: "https://www.google.com/s2/favicons?domain=cohesity.com&sz=64",
    is_active: true,
    scrape_cadence_hours: 12,
    store_full_text: true,
    access_policy: "public_fair_use",
    last_synced_at: new Date(Date.now() - 3600_000 * 4).toISOString(),
    last_status: "success",
    last_error: null,
    article_count: 36,
    created_at: new Date(Date.now() - 86400_000 * 30).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "src-003",
    created_by_oid: "admin",
    name: "Commvault Cloud Resilience Blog",
    website_url: "https://www.commvault.com/blogs",
    feed_url: "https://www.commvault.com/blogs/rss.xml",
    feed_type: "html_crawl",
    category: "competitor",
    favicon_url: "https://www.google.com/s2/favicons?domain=commvault.com&sz=64",
    is_active: true,
    scrape_cadence_hours: 12,
    store_full_text: true,
    access_policy: "public_fair_use",
    last_synced_at: new Date(Date.now() - 3600_000 * 5).toISOString(),
    last_status: "success",
    last_error: null,
    article_count: 52,
    created_at: new Date(Date.now() - 86400_000 * 30).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "src-004",
    created_by_oid: "admin",
    name: "Veeam Backup & Cyber Recovery Insights",
    website_url: "https://www.veeam.com/blog",
    feed_url: "https://www.veeam.com/blog/feed",
    feed_type: "rss",
    category: "competitor",
    favicon_url: "https://www.google.com/s2/favicons?domain=veeam.com&sz=64",
    is_active: true,
    scrape_cadence_hours: 12,
    store_full_text: true,
    access_policy: "public_fair_use",
    last_synced_at: new Date(Date.now() - 3600_000 * 1).toISOString(),
    last_status: "success",
    last_error: null,
    article_count: 64,
    created_at: new Date(Date.now() - 86400_000 * 30).toISOString(),
    updated_at: new Date().toISOString(),
  },
  {
    id: "src-005",
    created_by_oid: "admin",
    name: "Druva Cloud Security Dispatch",
    website_url: "https://www.druva.com/blog",
    feed_url: "https://www.druva.com/blog/feed",
    feed_type: "rss",
    category: "competitor",
    favicon_url: "https://www.google.com/s2/favicons?domain=druva.com&sz=64",
    is_active: true,
    scrape_cadence_hours: 12,
    store_full_text: true,
    access_policy: "public_fair_use",
    last_synced_at: new Date(Date.now() - 3600_000 * 8).toISOString(),
    last_status: "success",
    last_error: null,
    article_count: 29,
    created_at: new Date(Date.now() - 86400_000 * 30).toISOString(),
    updated_at: new Date().toISOString(),
  },
];

export const mockBlogArticles: BlogArticle[] = [
  {
    id: "art-001",
    source_id: "src-001",
    title: "Why Immutable Backups Don't Guarantee Recovery in Modern Active Directory Attacks",
    canonical_url: "https://www.rubrik.com/blog/architecture/active-directory-cleanroom-recovery",
    domain: "rubrik.com",
    author: "Christopher Miller, VP of Security Architecture",
    published_at: new Date(Date.now() - 3600_000 * 6).toISOString(),
    summary:
      "Having an immutable copy of Active Directory domain controllers is step one. But if the attacker maintains persistent Kerberos golden tickets inside your snapshot, restoring into production simply re-infects your identity tier.",
    content_markdown: `## The Fallacy of Static Immutability

When CISOs assess cyber resilience, the standard questionnaire asks: *"Are your backups immutable?"* 

While WORM storage and S3 Object Lock prevent an attacker from encrypting or deleting the backup files themselves, they provide zero guarantee about **what is inside the snapshot**.

\`\`\`
Attacker Foothold (Day -42) ──> Kerberos Ticket Persistence ──> Immutable Snapshot Created ──> Ransomware Trigger
\`\`\`

If an adversary has had dwell time within your domain infrastructure, your immutable snapshots contain the adversary's backdoors, scheduled tasks, and poisoned schema objects. Restoring that backup without automated cleanroom isolation simply restarts the breach clock.

### What Continuous Verification Demands

1. **Air-gapped Cleanroom Validation:** Booting machines in an isolated hypervisor sandbox with simulated DNS and Active Directory infrastructure.
2. **Post-boot Forensic Sweeps:** Scanning for dormant YARA signatures, unexpected scheduled tasks, and unauthorized domain trust modifications before network bridging.
3. **Recovery Time Objective (RTO) vs. Integrity Time Objective (ITO):** Measuring not just how fast bits move across the pipe, but how fast a cryptographically clean state is verified.`,
    reading_time_minutes: 6,
    lead_image_url: "https://images.unsplash.com/photo-1558494949-ef010cbdcc31?auto=format&fit=crop&w=800&q=80",
    tags: ["Active Directory", "Cleanroom", "Ransomware", "RTO"],
    is_saved: true,
    saved_notes: "Crucial distinction between WORM immutability and recovery integrity. Great reference for our Cleanroom article.",
    saved_tags: ["Priority Reference", "Cleanroom", "AD Attack"],
    created_at: new Date(Date.now() - 3600_000 * 6).toISOString(),
  },
  {
    id: "art-002",
    source_id: "src-002",
    title: "The Clean Room Recovery Checklist: 7 Steps Every CISO Must Automate",
    canonical_url: "https://www.cohesity.com/blogs/clean-room-checklist-automation",
    domain: "cohesity.com",
    author: "Elena Rostova, Chief Resilience Strategist",
    published_at: new Date(Date.now() - 3600_000 * 18).toISOString(),
    summary:
      "A technical walkthrough of isolating network perimeters, orchestrating automated forensic agents, and verifying snapshot integrity before staging enterprise production restore.",
    content_markdown: `## Beyond the Theoretical DR Runbook

Traditional disaster recovery tests occur once a quarter over a weekend with 15 engineers on a Zoom call. In a catastrophic ransomware incident, your infrastructure team is exhausted, the blast radius is unknown, and manual verification fails.

### The 7 Automated Verification Gates

* **Gate 1: Network Fence Protocol** — Micro-segmented ephemeral VLANs with strict firewall rules blocking egress traffic.
* **Gate 2: Active Directory Forest Decoupling** — Preventing restored domain controllers from broadcasting to branch offices.
* **Gate 3: Automated Malware Triage** — Memory scanning and filesystem differential checks against known threat actor IOCs.
* **Gate 4: Database Consistency Verification** — Executing automated DB integrity checks (DBCC CHECKDB) on restored SQL clusters.
* **Gate 5: Golden Image Differential** — Comparing system registry hives against known-good baseline images.
* **Gate 6: Simulated User Transaction Tests** — Synthetic ping transactions verifying application logic.
* **Gate 7: Progressive Egress Throttling** — Staged connection to production with deep packet inspection monitoring.`,
    reading_time_minutes: 8,
    lead_image_url: "https://images.unsplash.com/photo-1563986768609-322da13575f3?auto=format&fit=crop&w=800&q=80",
    tags: ["Disaster Recovery", "Runbooks", "Automation", "CISO"],
    is_saved: true,
    saved_notes: "Good procedural checklist. We can contrast this with MeshDefend's continuous autonomous verification.",
    saved_tags: ["Automation", "Checklist"],
    created_at: new Date(Date.now() - 3600_000 * 18).toISOString(),
  },
  {
    id: "art-003",
    source_id: "src-004",
    title: "Why Modern Cloud Workloads Make Periodic Backup Testing Mathematically Obsolete",
    canonical_url: "https://www.veeam.com/blog/cloud-native-recovery-gap-2026",
    domain: "veeam.com",
    author: "Marcus Vance, Principal Cloud Architect",
    published_at: new Date(Date.now() - 86400_000 * 2).toISOString(),
    summary:
      "Microservice architectures with distributed state, Kubernetes statefulsets, and multi-region DB replicas change state thousands of times per minute. Periodic point-in-time recovery testing leaves massive operational blind spots.",
    content_markdown: `## The Velocity Problem in Distributed Systems

In monolithic architectures, backing up a database and two application servers once every 24 hours provided acceptable risk mitigation. In modern cloud-native environments, microservices update schema definitions, asynchronous message queues (Kafka, RabbitMQ), and object stores independently.

Testing recovery once a month leaves a **30-day divergence gap**. If an orchestration script fails to account for a recent Helm chart migration or IAM role adjustment, the restored infrastructure fails at runtime.`,
    reading_time_minutes: 5,
    lead_image_url: "https://images.unsplash.com/photo-1451187580459-43490279c0fa?auto=format&fit=crop&w=800&q=80",
    tags: ["Cloud Native", "Kubernetes", "Microservices", "Continuous Testing"],
    is_saved: false,
    created_at: new Date(Date.now() - 86400_000 * 2).toISOString(),
  },
  {
    id: "art-004",
    source_id: "src-003",
    title: "Bridging the Chasm Between SecOps and Storage Infrastructure Teams",
    canonical_url: "https://www.commvault.com/blogs/secops-storage-collaboration",
    domain: "commvault.com",
    author: "Sarah Jenkins, Director of Cybersecurity",
    published_at: new Date(Date.now() - 86400_000 * 3).toISOString(),
    summary:
      "When security and infrastructure operate in silos, backups are treated as an IT storage cost rather than a frontline cyber defense tier. Here is how modern enterprises align incident response with recovery automation.",
    content_markdown: `Storage teams care about deduplication ratios and capacity consumption. Security teams care about lateral movement containment and blast radius reduction. 

Until these two teams share unified KPIs centered on **Verified Recovery Readiness**, incident response runbooks will remain broken during real-world ransomware negotiations.`,
    reading_time_minutes: 4,
    lead_image_url: "https://images.unsplash.com/photo-1573164713988-8665fc963095?auto=format&fit=crop&w=800&q=80",
    tags: ["SecOps", "Storage", "Culture", "Incident Response"],
    is_saved: false,
    created_at: new Date(Date.now() - 86400_000 * 3).toISOString(),
  },
];

export const mockSampleBlogDraft: BlogDraft = {
  id: "draft-001",
  run_id: "run-blog-7721",
  author_oid: "admin",
  version: 1,
  payload_hash: "sha256:c941e73998f5b497491bb49339a7b98ec34293f773950b7194f4c20790b0e52a",
  title: "Why Healthy Backups Do Not Equal Business Recovery Readiness",
  slug: "data-restoration-vs-business-recovery-readiness",
  target_persona: "CIO, CISO & Infrastructure Leaders",
  primary_keyword: "business recovery readiness",
  outline: [
    {
      h2: "1. The Technical Milestone vs Business Outcome Gap",
      purpose: "Explain why restoring files or virtual machines is not the same as resuming critical business services.",
      key_points: [
        "Backup job success measures data protection, not operational service readiness",
        "Critical services depend on identity, applications, networks, and cross-team coordination",
      ],
    },
    {
      h2: "2. Six Recurring Sources of Recovery Uncertainty",
      purpose: "Highlight fragmented visibility, unclear dependencies, stale plans, and manual coordination.",
      key_points: [
        "Disconnects across backup, DR, security, and IT operations",
        "Why target RTO and RPO differ from verified recovery evidence",
      ],
    },
    {
      h2: "3. Moving Toward Continuous Recovery Readiness (ResOC)",
      purpose: "Explain MeshDefend's Agentic Resilience Operations Platform and human-governed Agent Mesh approach.",
      key_points: [
        "Unified operational visibility across supported environments without rip-and-replace",
        "Mapping critical service dependencies and Predictable Minimum Viable Company (PMVC) priorities",
      ],
    },
    {
      h2: "4. Conclusion: Three Questions Every Leadership Team Should Ask",
      purpose: "Anchor discussion around business impact, service recovery, and priority order.",
      key_points: [
        "Start by mapping one critical business service",
        "Align IT, security, and business stakeholders around shared readiness evidence",
      ],
    },
  ],
  markdown_content: `# Why Healthy Backups Do Not Equal Business Recovery Readiness

When organizations face major operational or cyber disruptions, leadership teams frequently run into the same surprise:

> *"Our backups were running cleanly, yet restoring critical business operations took days of manual coordination."*

The disconnect comes from conflating **data restoration** with **business recovery readiness**.

## 1. Data Restoration Is a Technical Milestone. Business Recovery Is an Outcome.

Restoring files or virtual machines proves data can be copied back. Resuming a critical business service requires working applications, identity systems, databases, network connectivity, security checks, and authorized teams acting in the right order.

Across most enterprises, investments in backup, disaster recovery, cybersecurity, and infrastructure operations remain strong individually, yet siloed dashboards and static recovery plans create friction whenever decisions must cross teams.

## 2. Three Questions Every Resilience Leader Should Ask

1. What is at risk, and what would be the business impact of disruption?
2. Can we recover business operations, not just restore data?
3. Do we know what our business services depend on, what is affected, and in what order to recover?

## 3. Operationalizing Readiness with ResOC™

MeshDefend takes a complementary **Resilience Operations Centre (ResOC™)** approach powered by **Agent Mesh™**, connecting critical business services with IT infrastructure, data protection, and security operations across supported environments, with human-governed execution rather than rip-and-replace changes.

## Conclusion

Start by mapping one critical business service, its dependencies, and the evidence required to recover it with greater confidence.`,
  meta_description:
    "Why backup completion is not business recovery readiness. Learn how dependency visibility and ResOC resilience operations help bridge IT, security, and business priorities.",
  evidence_score: 94,
  grounded_evidence: [
    {
      claim: "WORM storage prevents snapshot deletion but does not verify snapshot malware absence",
      source: "NIST SP 800-34 Rev. 1: Contingency Planning Guide",
      url: "https://csrc.nist.gov/pubs/sp/800/34/r1/upd1/final",
      verification: "VERIFIED_INTERNAL",
    },
    {
      claim: "Adversaries maintain dwell time inside enterprise directory environments prior to encryption",
      source: "CISA #StopRansomware Playbook",
      url: "https://www.cisa.gov/stopransomware",
      verification: "VERIFIED_EXTERNAL",
    },
  ],
  reference_article_ids: ["art-001", "art-002"],
  internal_overlap_check: {
    passed: true,
    overlap_score: 12,
    competing_posts: [],
  },
  audit_feedback: "Clean technical voice. All 7 dimensions passed. Zero 12-word duplicate phrases detected.",
  status: "pending_approval",
  approver_oid: null,
  approved_at: null,
  created_at: new Date(Date.now() - 3600_000 * 3).toISOString(),
  updated_at: new Date().toISOString(),
};

export const mockSampleNewsletter: WTRNewsletter = {
  id: "news-001",
  run_id: "run-news-8812",
  author_oid: "admin",
  version: 1,
  payload_hash: "sha256:8812a14e95123fc481b7a2d740c838f72a44d82b3127814b9a910ec2981a7b4f",
  edition_title: "What The Resilience #24: Data Restoration Is Not Business Recovery",
  issue_number: 24,
  subject_lines: [
    "Why backup completion does not establish business recovery readiness",
    "What The Resilience #24: Closing the dependency and coordination gap",
    "From static recovery plans to continuous operational readiness",
  ],
  preview_text: "A backup can succeed while the business service remains difficult to recover. Here is what to examine.",
  executive_takeaway:
    "Many organizations invest across backup, DR, security, and IT operations, yet siloed visibility and unmapped dependencies create delays when recovering critical services.",
  podcast_insight:
    "Hypothetical discussion prompt: What separates a technically successful restore from readiness to resume customer-facing business operations?",
  core_deep_dive: `### Business Recovery Readiness vs Data Restoration

Enterprises rarely fail recovery because storage tools failed to copy files. Delays happen when teams lack a shared view of service dependencies, current runbooks, recovery evidence, and cross-team approvals.

**What a Resilience Operations Centre (ResOC) model emphasizes:**
- Connecting business priorities (Minimum Viable Company) with technical operations.
- Mapping upward impact and downward dependencies across applications and shared infrastructure.
- Supporting human-governed investigation and recovery preparation rather than treating backup status as proof of readiness.`,
  market_signals: [
    {
      headline: "Identity Dependencies Remain Central to Recovery Planning",
      source_domain: "rubrik.com",
      source_url: "https://www.rubrik.com/blog",
      why_it_matters: "Highlights why recovering individual infrastructure servers is incomplete without validated directory and application dependencies.",
    },
    {
      headline: "Cross-Platform Recovery Operations Focus Shifts to Operational Evidence",
      source_domain: "cohesity.com",
      source_url: "https://www.cohesity.com/blogs",
      why_it_matters: "Signals wider enterprise demand for verifiable recovery exercises rather than assumed RTO compliance.",
    },
    {
      headline: "Hybrid Cloud Workloads Increase Dependency Complexity",
      source_domain: "veeam.com",
      source_url: "https://www.veeam.com/blog",
      why_it_matters: "Underscores why static annual recovery diagrams quickly drift from live multi-cloud architectures.",
    },
  ],
  reader_qa: {
    question: "How should we distinguish an RTO target from recovery readiness evidence?",
    asked_by: "Reader Discussion (Illustrative)",
    response:
      "An RTO is a target objective for resumption time, whereas recovery evidence documents what was tested, under what scope and conditions, what dependencies were included, and any open exceptions requiring remediation.",
  },
  actionable_checklist: [
    "Identify one critical business service and document its application, identity, and shared infrastructure dependencies.",
    "Review whether recent recovery exercises validated business functionality or only system boot and file restoration.",
    "Align IT operations, security, and business continuity leads on recovery priority order and approval ownership.",
  ],
  full_markdown: `# What The Resilience (WTR) | Issue #24
## Data Restoration Is Not Business Recovery

**Executive Summary:** Many organizations invest across backup, DR, security, and IT operations, yet siloed visibility and unmapped dependencies create friction when recovering critical business services.

---

### Core Theme
A backup can succeed while the service that depends on it remains hard to resume. Moving toward a Resilience Operations Centre (ResOC) perspective helps leaders connect business priorities, technical dependencies, and recovery evidence.

---

### WTR Action Checklist
1. [ ] Map one critical business service end to end with its application, identity, and infrastructure dependencies.
2. [ ] Distinguish target RTO/RPO objectives from observed test evidence and documented exceptions.
3. [ ] Confirm escalation ownership and approval steps across IT, security, and continuity teams.`,
  rendered_html: `<div style="max-width:640px;margin:0 auto;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background-color:#ffffff;color:#1e293b;padding:32px 24px;border:1px solid #e2e8f0;border-radius:12px;">
  <div style="border-bottom:2px solid #ea580c;padding-bottom:16px;margin-bottom:24px;">
    <span style="background-color:#fff7ed;color:#c2410c;padding:4px 8px;border-radius:4px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;">What The Resilience</span>
    <h1 style="font-size:22px;color:#0f172a;margin:12px 0 4px 0;line-height:1.3;">Issue #24: Data Restoration Is Not Business Recovery</h1>
    <p style="font-size:13px;color:#64748b;margin:0;">Business Recovery Readiness & Resilience Operations</p>
  </div>
  <div style="background-color:#f8fafc;border-left:4px solid #ea580c;padding:16px;margin-bottom:24px;border-radius:0 8px 8px 0;">
    <strong style="display:block;font-size:11px;color:#c2410c;text-transform:uppercase;margin-bottom:6px;">Executive Summary</strong>
    <p style="font-size:14px;line-height:1.6;margin:0;color:#334155;">A backup is a technical milestone. Resuming critical business operations depends on dependencies, coordination, and validated readiness across IT, protection, and security.</p>
  </div>
  <div style="margin-top:32px;padding-top:16px;border-top:1px solid #e2e8f0;text-align:center;font-size:11px;color:#94a3b8;">
    MeshDefend | What The Resilience (WTR) | https://www.meshdefend.ai/
  </div>
</div>`,
  based_on_blog_id: "draft-001",
  reference_article_ids: ["art-001", "art-002", "art-003"],
  status: "pending_approval",
  approver_oid: null,
  approved_at: null,
  created_at: new Date(Date.now() - 3600_000 * 2).toISOString(),
  updated_at: new Date().toISOString(),
};

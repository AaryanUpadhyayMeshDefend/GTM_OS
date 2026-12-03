// Application defaults; upstream files and existing user documents are preserved.
export const CANONICAL_COMPANY_KNOWLEDGE_SUMMARY = `# MeshDefend Company & Product Knowledge

- Brand: MeshDefend (https://www.meshdefend.ai/, hello@meshdefend.ai)
- Category: ResOC™: Resilience Operations Centre (use ResOC™ on first mention; British spelling "Centre")
- Platform: MeshDefend, an Agentic Resilience Operations Platform powered by Agent Mesh™ (always write Agent Mesh™ with a space)
- Co-Founders: Tejas Pandit and Ravi Chitloor (enterprise systems, data protection, infrastructure, and cybersecurity background)
- Editorial Initiative: What The Resilience (WTR) weekly newsletter and podcast

## Core Problem & Positioning
- Data restoration is a technical milestone. Business recovery is a business outcome.
- Organizations invest across backup, DR, cybersecurity, continuity, and IT ops, yet fragmented visibility, unclear dependencies, stale plans, manual handoffs, and missing evidence create recovery uncertainty.
- MeshDefend connects critical business services (Application View, MVC / PMVC) with IT infrastructure, data protection, and security operations through an agentic, human-governed operating model.
- Complementary layer: Vendor-agnostic design philosophy ("no rip-and-replace"); complements rather than replaces backup tools, SOC, NOC, or EDR/XDR.

## Collateral Themes & Audiences
- Themes: Unified Resilience Observability, AI-assisted Monitoring & Incident Resolution (AI ResOps Engineer), Recovery Evidence & Compliance Reporting, Continuous Recovery Readiness.
- Audiences: Enterprises (CEO/board, CIO, CISO, CRO/risk, CTO/infrastructure, IT ops, business continuity/DR, compliance/audit), Advisory & Consulting, Systems Integrators, MSPs.

## Strict Boundaries
- Never fabricate customer names, metrics/MTTR reductions, funding, founding dates, partnerships, certifications, or unverified capabilities such as automated cleanroom provisioning or guaranteed recovery.
- Do not use em dashes in external copy.`;

export const CANONICAL_VOICE_PROFILE = `# Writing Guidelines (MeshDefend & WTR)

1. Lead with the business problem, not the technology stack.
2. Explain why restoring data and restoring business operations are different outcomes.
3. Connect resilience to business risk, continuity, dependencies, and making existing investments effective.
4. Present AI (Agent Mesh™ / AI ResOps Engineer) as human-governed operational support, not unrestricted autonomy.
5. Tailor depth to the reader: board, CIO, CISO, CRO, CTO, IT Ops, BC/DR, compliance, advisor, SI, or MSP.
6. Keep prose clear, grounded, and free of hype, clickbait, excessive emoji, and em dashes (never use the em dash character).
7. Brand style: Write MeshDefend (never Mesh Defend, Meshdefend, or MeshDefend AI), Agent Mesh™ with a space, and ResOC™: Resilience Operations Centre (British spelling).
8. Preferred wording: use "business recovery readiness", "supported integrations and workflows", "human-governed execution", and "reduce recovery uncertainty" instead of guaranteed outcomes or universal compatibility claims.
9. Cite primary independent sources for stats, regulations, and incidents; label illustrative examples clearly as hypothetical.`;

export const meshdefendMemoryTemplates: Record<string, string> = {
  "references/company-knowledge.md": `${CANONICAL_COMPANY_KNOWLEDGE_SUMMARY}\n`,
  "references/story-bank.md": `# Experience Library

- filled: no

Real experiences approved for use in Tejas's writing. Include only events and views confirmed by Tejas or an authorised reviewer. Public LinkedIn references belong in Saved Posts.

## Decisions and lessons
- What decision was made, and why?
- What was the technical or business constraint?
- What did you learn or change?

## Cyber recovery and resilience examples
- Describe a real exercise, handoff, incident lesson, or operating observation.
- Record the date and source where known. Leave unknown details blank.
- Distinguish a past event from a proposed exercise.

## Views Tejas is comfortable expressing
- Position:
- Reasoning and limitations:

## Publication permissions
- Which people, organisations, and details may be named?
- Which information must remain private?
- Who approved the experience for public use?

## Evidence references
Link any approved internal evidence. A personal account alone does not independently verify MeshDefend capabilities, customer outcomes, or performance statistics.
`,
  "references/voice-profile.md": `${CANONICAL_VOICE_PROFILE}\n`,
  "references/content-plan.md":
    "# Content Calendar\n\nNo saved content plan yet. Use Content Calendar to plan topics, intended readers, evidence sources, and publication dates.\n",
  "references/engagement-log.md":
    "# Conversation Notes\n\nNo saved notes yet. Record relevant discussions, confirmed replies, and follow-up decisions.\n",
};

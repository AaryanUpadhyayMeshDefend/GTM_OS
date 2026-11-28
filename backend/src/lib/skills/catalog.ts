export const skillCatalog = [
  ["linkedin-post-writer", "Create Post", "Develop a MeshDefend post with saved research, a clear perspective, and evidence review."],
  ["linkedin-interviewer", "Capture Experience", "Record Tejas's real decisions, technical lessons, and examples approved for public use."],
  ["linkedin-humanizer", "Review Writing", "Check clarity, technical credibility, tone, and Tejas's writing guidelines."],
  ["linkedin-hook-extractor", "Analyse Post Structure", "Study a reference post's opening and structure without copying its wording or claims."],
  ["linkedin-content-planner", "Content Calendar", "Plan MeshDefend posts about cyber recovery, resilience, leadership, and approved product knowledge."],
  ["linkedin-repurposer", "Adapt Existing Content", "Turn MeshDefend articles, technical notes, or podcast transcripts into a brief for Create Post."],
  ["linkedin-comment-drafter", "Draft Comment", "Prepare a useful contribution to a relevant security or resilience discussion."],
  ["linkedin-reply-handler", "Draft Replies", "Prepare relevant replies to LinkedIn comments for your review."],
  ["linkedin-thread-monitor", "Conversation Follow-ups", "Check selected LinkedIn discussions for replies and follow-up opportunities."],
  ["linkedin-engager-analytics", "Audience Insights", "Assess how a post's audience relates to MeshDefend's target buyers."],
  ["linkedin-profile-optimizer", "Profile Review", "Review a founder or company representative's LinkedIn profile for the intended audience."],
  ["linkedin-employee-advocacy", "Team Content Plan", "Plan an optional LinkedIn programme for MeshDefend team members."],
] as const;
export type SkillId = typeof skillCatalog[number][0];
export const memoryPaths = ["references/company-knowledge.md", "references/voice-profile.md", "references/story-bank.md", "references/engagement-log.md", "references/content-plan.md"] as const;

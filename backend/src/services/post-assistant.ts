import { ChatOpenAI } from "@langchain/openai";
import {
  chatClientConfig,
  extractModelTextContent,
  modelFor,
  normalizeChatRateLimitError,
  resolveGroqEnrichModels,
  runWithGroqPool,
  stripReasoningBlocks,
  trimChatHistoryForBudget,
} from "../lib/llm.js";

export type PostChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type PostChatReference = {
  id: string;
  author: string;
  authorHeadline?: string;
  text: string;
  postUrl?: string;
  keyword?: string;
  notes?: string;
};

export type LinkedInAssistantBrandOptions = {
  companyName?: string;
  authorName?: string;
  authorRole?: string;
  positioningSummary?: string;
  voiceSummary?: string;
  maxPostChars?: number;
  bannedPhrases?: string[];
  preferredTerms?: Array<{ avoid: string; use_instead: string }>;
  requireClosingQuestion?: boolean;
  allowQuestionHooks?: boolean;
  brainContext?: string;
  styleExamples?: Array<{ kind: "past_post" | "approved_edit"; text: string }>;
};

const MAX_TOTAL_INPUT_CHARS = 9_000;

/** Conversational Groq assistant beside the manual LinkedIn Writing Pad; enforces strict token budget for 7,000 ITPM models. */
export async function chatWithLinkedInAssistant(input: {
  messages: PostChatMessage[];
  references: PostChatReference[];
  globalKnowledge?: Array<{ trustTier: string; title: string; sourceLabel: string; url?: string; snippet: string }>;
  currentDraft?: { title?: string; text?: string };
  brandConfig?: LinkedInAssistantBrandOptions;
}): Promise<{ reply: string; model: string }> {
  const model = modelFor("draft");
  const config = chatClientConfig(process.env, model);
  if (!config) {
    throw new Error("Configure GROQ_API_KEY in .env to enable LinkedIn AI Chat.");
  }

  const companyName = input.brandConfig?.companyName || "MeshDefend";
  const authorName = input.brandConfig?.authorName || "Tejas Pandit";
  const authorRole = input.brandConfig?.authorRole || "Founder & CEO";
  const maxChars = input.brandConfig?.maxPostChars ?? 3000;
  const refs = input.references.slice(0, 4);

  const bannedBlock = input.brandConfig?.bannedPhrases?.length
    ? `Avoid: ${input.brandConfig.bannedPhrases.slice(0, 12).join(", ")}.`
    : "";
  const preferredBlock = input.brandConfig?.preferredTerms?.length
    ? `Prefer: ${input.brandConfig.preferredTerms
        .slice(0, 6)
        .map((t) => `"${t.avoid}"->"${t.use_instead}"`)
        .join("; ")}.`
    : "";

  const rulesHeader = `You are ${companyName}'s LinkedIn Editorial & Research Co-Pilot for ${authorName} (${authorRole}).
Rules:
1. Give sharp, concise coaching: 2-3 hook options, angle critiques, or specific Before->After line edits when asked. No fluff.
2. External LinkedIn posts & competitor blogs are external viewpoints — NEVER state them as ${companyName} features or stats unless present in VERIFIED BRAIN.
3. Enforce voice rules: strong 210-char opening pull, ${input.brandConfig?.allowQuestionHooks ? "statement or question hooks ok" : "prefer statement hooks"}, ${input.brandConfig?.requireClosingQuestion !== false ? "specific closing question" : "clean closing takeaway"}, <= ${maxChars} chars. ${bannedBlock} ${preferredBlock}
4. LINKED POSTS RULE: ${refs.length} LinkedIn post(s) ARE ATTACHED below under USER-LINKED POSTS. When user refers to "this link post", "linked post", or "these posts", analyze them directly — never ask for a URL.${
    input.brandConfig?.voiceSummary ? `\nAuthor Voice: ${input.brandConfig.voiceSummary.slice(0, 260)}` : ""
  }`;

  const latestTurnPrefix =
    refs.length > 0
      ? `[Linked posts attached in UI: ${refs.map((r, i) => `#${i + 1} ${r.author}`).join(", ")}]\n`
      : "";
  const langchainHistory = trimChatHistoryForBudget(input.messages, {
    maxHistoryChars: 2_200,
    latestTurnPrefix,
    latestCap: 1_200,
  });
  const historyChars = langchainHistory.reduce((sum, [, txt]) => sum + txt.length, 0);
  const remainingSystemBudget = Math.max(3_600, MAX_TOTAL_INPUT_CHARS - historyChars - rulesHeader.length - 180);

  // Allocate budget in strict priority order: Linked Posts -> Current Pad -> Verified Brain -> Super Knowledge -> Style Example
  let budgetLeft = remainingSystemBudget;

  const padBudget = input.currentDraft?.text?.trim() ? Math.min(2_000, Math.floor(budgetLeft * 0.35)) : 40;
  const refBudget = refs.length ? Math.min(2_600, Math.max(900, budgetLeft - padBudget - 1_200)) : 40;

  const perRefChars = refs.length ? Math.max(280, Math.floor((refBudget - refs.length * 110) / refs.length)) : 0;
  const refBlock = refs.length
    ? refs
        .map(
          (r, idx) =>
            `[Linked ${idx + 1} | ${r.author}${r.authorHeadline ? ` (${r.authorHeadline.slice(0, 45)})` : ""}${r.keyword ? ` | ${r.keyword.slice(0, 50)}` : ""}]${
              r.notes ? `\nNote: ${r.notes.slice(0, 100)}` : ""
            }\n${r.text.slice(0, perRefChars)}`,
        )
        .join("\n---\n")
        .slice(0, refBudget)
    : "None attached.";
  budgetLeft = Math.max(0, budgetLeft - refBlock.length);

  const draftTitle = input.currentDraft?.title?.trim().slice(0, 120) || "(None)";
  const rawPad = input.currentDraft?.text?.trim() || "";
  const draftText = rawPad ? rawPad.slice(0, Math.max(200, Math.min(padBudget, budgetLeft))) : "(Empty)";
  budgetLeft = Math.max(0, budgetLeft - draftText.length - draftTitle.length);

  const brainLimit = Math.min(1_200, Math.floor(budgetLeft * 0.65));
  const brainSection =
    brainLimit >= 180 && input.brandConfig?.brainContext
      ? `\n=== VERIFIED BRAIN ===\n${input.brandConfig.brainContext.slice(0, brainLimit)}\n`
      : "";
  budgetLeft = Math.max(0, budgetLeft - brainSection.length);

  const exLimit = Math.min(350, budgetLeft);
  const examplesBlock =
    exLimit >= 120 && input.brandConfig?.styleExamples?.length
      ? `\n=== AUTHOR STYLE ===\n${input.brandConfig.styleExamples
          .slice(0, 1)
          .map((ex) => `[${ex.kind}]: ${ex.text.slice(0, exLimit - 30)}`)
          .join("\n")}\n`
      : "";
  budgetLeft = Math.max(0, budgetLeft - examplesBlock.length);

  const superLimit = Math.min(750, budgetLeft);
  const superBlock =
    superLimit >= 150 && input.globalKnowledge?.length
      ? `\n=== WORKSPACE KNOWLEDGE ===\n${input.globalKnowledge
          .slice(0, 3)
          .map((g, idx) => `[W${idx + 1}|${g.trustTier}] ${g.title.slice(0, 70)}: ${g.snippet.slice(0, 140)}`)
          .join("\n")
          .slice(0, superLimit - 35)}\n`
      : "";

  const systemPrompt = `${rulesHeader}${examplesBlock}${brainSection}${superBlock}
=== USER-LINKED POSTS (${refs.length} ATTACHED) ===
${refBlock}

=== CURRENT WRITING PAD ===
Title: ${draftTitle}
Text (${rawPad.length} chars):
${draftText}`.slice(0, Math.max(3_200, MAX_TOTAL_INPUT_CHARS - historyChars));

  const isGroq = config.baseURL.includes("api.groq.com");
  const invokeAssistant = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
    const isQwen = cfg.model.toLowerCase().includes("qwen");
    const client = new ChatOpenAI({
      model: cfg.model,
      temperature: 0.25,
      maxTokens: cfg.baseURL.includes("api.groq.com") ? (isQwen ? 750 : 900) : 900,
      apiKey: cfg.apiKey,
      configuration: { baseURL: cfg.baseURL },
      timeout: 45_000,
      maxRetries: cfg.baseURL.includes("api.groq.com") ? 0 : 1,
    });
    const response = await client.invoke([["system", systemPrompt], ...langchainHistory]);
    const rawReply = extractModelTextContent(response.content);
    return {
      reply: stripReasoningBlocks(rawReply) || "I could not generate a reply for that question. Try rephrasing.",
      model: cfg.model,
    };
  };

  try {
    return isGroq
      ? await runWithGroqPool({ model, fallbackModels: resolveGroqEnrichModels() }, invokeAssistant)
      : await invokeAssistant({ ...config, model });
  } catch (err) {
    throw normalizeChatRateLimitError(err);
  }
}

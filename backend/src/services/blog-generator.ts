import {
  isChatModelConfigured,
  modelFor,
  chatClientConfig,
  extractModelTextContent,
  normalizeChatRateLimitError,
  resolveGroqEnrichModels,
  runWithGroqPool,
  stripReasoningBlocks,
  trimChatHistoryForBudget,
} from "../lib/llm.js";
import { ChatOpenAI } from "@langchain/openai";

export type BlogDraftResult = {
  title: string;
  markdown: string;
};

export type NewsletterResult = {
  issueNumber: number;
  subjectLines: [string, string, string];
  previewText: string;
  markdown: string;
  renderedHtml: string;
};

export type DynamicBlogBrandOptions = {
  companyName?: string;
  positioningSummary?: string;
  blogSystemPrompt?: string;
  newsletterSystemPrompt?: string;
  newsletterName?: string;
  newsletterTagline?: string;
  newsletterFooter?: string;
  newsletterAccentHex?: string;
  brainContext?: string;
};

export async function generateTechnicalBlog(input: {
  references: Array<{ title: string; domain: string; content: string }>;
  prompt: string;
  brandConfig?: DynamicBlogBrandOptions;
}): Promise<BlogDraftResult> {
  const { references, prompt, brandConfig } = input;
  const companyName = brandConfig?.companyName || "MeshDefend";
  const positioning =
    brandConfig?.positioningSummary ||
    "an Agentic Resilience Operations Platform powered by Agent Mesh™ (ResOC™: Resilience Operations Centre) that connects critical business services with IT infrastructure, data protection, and security operations for business recovery readiness.";
  const customBlogInstructions =
    brandConfig?.blogSystemPrompt ||
    "Lead with the business recovery readiness problem, not just the technology stack. Challenge superficial assumptions with concrete operational mechanisms and cite independent external sources. Do not use em dashes or invent metrics, customer stories, or unverified automated cleanroom capabilities.";
  const refContext = references
    .map(
      (r, i) =>
        `### Reference [${i + 1}] from ${r.domain}: "${r.title}"\n${r.content.slice(0, 1500)}`
    )
    .join("\n\n---\n\n");

  const systemPrompt = `You are a Principal Resilience Architect writing for ${companyName}.
${companyName} positioning: ${positioning}
${brandConfig?.brainContext ? `\n=== VERIFIED WORKSPACE KNOWLEDGE ===\n${brandConfig.brainContext.slice(0, 2200)}\n` : ""}
Your task is to write an original, substantive technical article tailored to senior infrastructure, security, and risk leaders.

${customBlogInstructions}
Never invent customer statistics, unverified performance claims, automated cleanroom provisioning, or copy competitor claims as your own. Do not use em dashes.
Tone: Direct, pragmatic, credible, educational first, zero corporate hype.
Output format: Markdown with a strong H1 title, clean H2/H3 section headers, practical tables or bulleted takeaways, and a restrained conclusion.`;

  const userMessage = `Reference material:\n${refContext}\n\nEditorial Direction:\n${prompt}\n\nPlease generate the full technical blog post now:`;

  if (isChatModelConfigured()) {
    try {
      const model = modelFor("draft");
      const config = chatClientConfig(process.env, model);
      if (config) {
        const isGroq = config.baseURL.includes("api.groq.com");
        const runDraftCall = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
          const client = new ChatOpenAI({
            model: cfg.model,
            temperature: 0.7,
            maxTokens: cfg.baseURL.includes("api.groq.com") ? 850 : undefined,
            apiKey: cfg.apiKey,
            configuration: { baseURL: cfg.baseURL },
            timeout: 60_000,
          });
          const res = await client.invoke([
            ["system", systemPrompt],
            ["human", userMessage],
          ]);
          const rawText = extractModelTextContent(res.content);
          const text = stripReasoningBlocks(rawText);
          if (!text) {
            throw new Error("Blog generation model returned empty output.");
          }
          return text;
        };

        const text = isGroq
          ? await runWithGroqPool({ model, fallbackModels: resolveGroqEnrichModels() }, runDraftCall)
          : await runDraftCall({ ...config, model });
        const titleMatch = text.match(/^#\s+(.+)$/m);
        const title = titleMatch ? titleMatch[1].trim() : "Continuous Cyber Resilience Architecture";

        return {
          title,
          markdown: text,
        };
      }
    } catch (err) {
      console.warn("LLM generation encountered an issue, falling back to heuristic generator:", err);
    }
  }

  // Fallback structured template when LLM key is unconfigured or offline
  const primaryRef = references[0] || {
    title: "Data Protection and Recovery Readiness",
    domain: "industry-reference.example",
    content: "",
  };

  const title = `From Data Restoration to Business Recovery Readiness`;
  const markdown = `# ${title}

## Why Data Restoration Is Only a Technical Milestone
Many enterprises invest heavily across backup, disaster recovery, cybersecurity, business continuity, and infrastructure operations. When an operational disruption or security incident strikes, teams often discover an uncomfortable gap: individual backups completed cleanly, yet restoring critical business services stalls across disconnected consoles, unclear dependencies, and manual coordination.

Data restoration proves files or virtual machines were copied back. **Business recovery** requires applications, identity, databases, storage, network connectivity, security checks, and accountable teams to function together around agreed priorities.

---

## Six Recurring Sources of Recovery Uncertainty

1. **Fragmented visibility:** Separate operational teams watch separate tools, making it harder to tell which technical issues threaten priority services.
2. **Unclear dependencies:** Applications rely on shared databases, identity providers, and infrastructure that span teams and environments.
3. **Static planning:** Recovery runbooks and topology diagrams quickly go stale after production changes.
4. **Manual coordination:** Reconstructing context across **${primaryRef.domain}**-style protection tools, ticketing, and runbooks delays decisions under pressure.
5. **Weak recovery evidence:** Target RTOs and RPOs measure intent, not verified readiness of an end-to-end business service.
6. **Vendor heterogeneity:** Different platforms expose different telemetry and operational workflows.

---

## Three Executive Questions to Anchor Resilience Operations

1. What is at risk, and what would be the business impact of disruption?
2. Can we recover critical business operations, not just restore data?
3. Do we know what each critical service depends on, what is affected, and in what order to recover?

Through a complementary Resilience Operations Centre (ResOC™) operating model, organizations can connect business impact context with IT and security telemetry using human-governed workflows rather than treating recovery as an annual checklist.

## Practical Next Steps

- [ ] Map one critical business service end to end across applications, identity, data protection, and shared infrastructure.
- [ ] Separate backup completion metrics from service-level recovery evidence reviewed with IT, security, and continuity owners.
- [ ] Define approval gates and roles before disruption occurs so teams share one operational view during recovery.`;

  return { title, markdown };
}

export type BlogChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type BlogChatReference = {
  title: string;
  domain: string;
  canonical_url?: string;
  content: string;
  saved_notes?: string;
};

export async function chatWithBlogAssistant(input: {
  messages: BlogChatMessage[];
  references: BlogChatReference[];
  createdBlogs?: Array<{ title: string; markdown: string; updatedAt?: string }>;
  globalKnowledge?: Array<{ trustTier: string; title: string; sourceLabel: string; url?: string; snippet: string }>;
  mode?: "blog" | "newsletter";
  currentDraft?: { title?: string; markdown?: string };
  brandConfig?: DynamicBlogBrandOptions;
}): Promise<{ reply: string; model: string }> {
  const model = modelFor("draft");
  const config = chatClientConfig(process.env, model);
  if (!config) {
    throw new Error("Configure GROQ_API_KEY in .env to enable AI research chat.");
  }

  const refs = input.references.slice(0, 4);
  const perRef = refs.length <= 2 ? 900 : 500;
  const refBlock = refs.length
    ? refs
        .map(
          (r, idx) =>
            `[${idx + 1}] "${r.title.slice(0, 80)}" (${r.domain})${
              r.saved_notes ? ` | Note: ${r.saved_notes.slice(0, 120)}` : ""
            }\n${r.content.slice(0, perRef)}`
        )
        .join("\n---\n")
        .slice(0, 2400)
    : "No external saved research articles attached.";

  const created = (input.createdBlogs ?? []).slice(0, 3);
  const createdBlock = created.length
    ? created
        .map((b, idx) => `[Blog ${idx + 1}] "${b.title.slice(0, 80)}"\n${b.markdown.slice(0, 650)}`)
        .join("\n---\n")
        .slice(0, 2100)
    : "";

  const superBlock = input.globalKnowledge?.length
    ? input.globalKnowledge
        .slice(0, 3)
        .map((g, idx) => `[W${idx + 1}|${g.trustTier}] ${g.title.slice(0, 70)}: ${g.snippet.slice(0, 150)}`)
        .join("\n")
        .slice(0, 750)
    : "";

  const draftTitle = input.currentDraft?.title?.trim().slice(0, 120) || "(Untitled)";
  const draftMd = input.currentDraft?.markdown?.trim().slice(0, 1800) || "(Empty writing pad)";
  const isNewsletter = input.mode === "newsletter";
  const companyName = input.brandConfig?.companyName || "MeshDefend";
  const brainSection = input.brandConfig?.brainContext ? `\n\n${input.brandConfig.brainContext.slice(0, 1200)}\n\n` : "";
  const extraGuidance = isNewsletter
    ? (input.brandConfig?.newsletterSystemPrompt || "").slice(0, 500)
    : (input.brandConfig?.blogSystemPrompt || "").slice(0, 500);

  const langchainMessages = trimChatHistoryForBudget(input.messages, {
    maxHistoryChars: 2_200,
    latestCap: 1_200,
  });
  const historyChars = langchainMessages.reduce((sum, [, txt]) => sum + txt.length, 0);
  const maxSystemChars = Math.max(3_600, 9_200 - historyChars);

  const systemPrompt = (isNewsletter
    ? `You are ${companyName}'s Newsletter Editorial & Research Chat Assistant.
Rules: Help compose manually; never overwrite the pad unsolicited. Separate competitor/social claims from ${companyName} verified capabilities.
${extraGuidance ? `Guidelines: ${extraGuidance}\n` : ""}${brainSection}${
        createdBlock ? `=== CREATED BLOGS ===\n${createdBlock}\n\n` : ""
      }=== SAVED RESEARCH BLOGS ===\n${refBlock}\n\n${
        superBlock ? `=== WORKSPACE KNOWLEDGE ===\n${superBlock}\n\n` : ""
      }=== CURRENT NEWSLETTER DRAFT ===\nTitle: ${draftTitle}\n${draftMd}`
    : `You are ${companyName}'s Technical Research & Editorial Chat Assistant.
Rules: Never overwrite the Writing Pad unsolicited; give focused feedback, outlines, or technical contrasts. Ground claims carefully.
${extraGuidance ? `Guidelines: ${extraGuidance}\n` : ""}${brainSection}=== SAVED REFERENCE BLOGS ===\n${refBlock}\n\n${
        superBlock ? `=== WORKSPACE KNOWLEDGE ===\n${superBlock}\n\n` : ""
      }=== CURRENT BLOG DRAFT ===\nTitle: ${draftTitle}\n${draftMd}`
  ).slice(0, maxSystemChars);

  const isGroq = config.baseURL.includes("api.groq.com");
  const invokeAssistant = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
    const client = new ChatOpenAI({
      model: cfg.model,
      temperature: 0.3,
      maxTokens: cfg.baseURL.includes("api.groq.com") ? 750 : 1100,
      apiKey: cfg.apiKey,
      configuration: { baseURL: cfg.baseURL },
      timeout: 45_000,
      maxRetries: cfg.baseURL.includes("api.groq.com") ? 0 : 1,
    });
    const response = await client.invoke([["system", systemPrompt], ...langchainMessages]);
    const rawReply = extractModelTextContent(response.content);
    const reply = stripReasoningBlocks(rawReply);
    return {
      reply: reply || "I could not generate a response for that question. Try rephrasing.",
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

/** Removes inline data-URI images and code blocks so blog summaries fit fast model budgets. */
export function prepareMarkdownForSummary(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\(data:image\/[^)]+\)/gi, " ")
    .replace(/<img[^>]*src=["']data:image\/[^"']+["'][^>]*>/gi, " ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4200);
}

/** Generates a concise 1-2 sentence editorial excerpt grounded in the blog title and body. */
export async function generateBlogSummary(input: {
  title?: string;
  category?: string;
  contentMarkdown?: string;
}): Promise<{ summary: string; model: string }> {
  const title = (input.title ?? "").trim().slice(0, 220);
  const category = (input.category ?? "").trim().slice(0, 80);
  const body = prepareMarkdownForSummary(input.contentMarkdown ?? "");
  if (!title && !body) {
    throw new Error("Add a headline or article content before generating a summary.");
  }

  const model = modelFor("fast");
  const config = chatClientConfig(process.env, model);
  if (!config) {
    throw new Error("Configure GROQ_API_KEY (or LLM provider) in .env to generate AI summaries.");
  }

  const systemPrompt = [
    "You are an editorial assistant for MeshDefend.",
    "Write one crisp 1 to 2 sentence summary for a blog card & SEO meta description (target 120-160 characters, hard max 165 characters).",
    "End as a complete sentence with no trailing ellipsis ('...'), no brackets ('[ ]'), no '//' dividers, and avoid calling posts 'dispatches' or 'articles' (use 'blog' if needed).",
    "Ground every statement strictly in the provided headline and blog draft. Do not invent metrics or claims.",
    "Return ONLY the plain-text summary sentences with no quotation marks, markdown headers, labels, or preamble.",
  ].join(" ");

  const humanPrompt = [
    title ? `Headline: ${title}` : "",
    category ? `Category: ${category}` : "",
    body ? `Blog Content:\n${body}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const isGroq = config.baseURL.includes("api.groq.com");
  const invokeSummary = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
    const client = new ChatOpenAI({
      model: cfg.model,
      temperature: 0.25,
      maxTokens: 120,
      apiKey: cfg.apiKey,
      configuration: { baseURL: cfg.baseURL },
      timeout: 30_000,
      maxRetries: cfg.baseURL.includes("api.groq.com") ? 0 : 1,
    });
    const res = await client.invoke([
      ["system", systemPrompt],
      ["human", humanPrompt],
    ]);
    const raw = extractModelTextContent(res.content);
    const cleaned = stripReasoningBlocks(raw)
      .replace(/^(summary|excerpt)\s*:\s*/i, "")
      .replace(/^["'“]+|["'”]+$/g, "")
      .replace(/\s+/g, " ")
      .replace(/\.{3,}$/g, "")
      .trim();
    if (!cleaned) {
      throw new Error("AI summary model returned empty output.");
    }
    let bounded = cleaned;
    if (bounded.length > 165) {
      const slice = bounded.slice(0, 165);
      const sentenceEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
      if (sentenceEnd >= 80) {
        bounded = slice.slice(0, sentenceEnd + 1).trim();
      } else {
        const spaceIdx = slice.lastIndexOf(" ");
        bounded = (spaceIdx > 60 ? slice.slice(0, spaceIdx) : slice).replace(/[,;:\-–—]+$/g, "").trim();
      }
    }
    return { summary: bounded, model: cfg.model };
  };

  try {
    return isGroq
      ? await runWithGroqPool({ model, fallbackModels: resolveGroqEnrichModels() }, invokeSummary)
      : await invokeSummary({ ...config, model });
  } catch (err) {
    throw normalizeChatRateLimitError(err);
  }
}

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineEmailMarkdown(text: string): string {
  let escaped = escapeEmailHtml(text);
  escaped = escaped.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" style="color:#0f172a;text-decoration:underline;">$1</a>');
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#0f172a;">$1</strong>');
  escaped = escaped.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 4px;border-radius:3px;font-size:12px;">$1</code>');
  return escaped;
}

export function renderManualNewsletterHtml(input: {
  issueNumber: number;
  subjectLine: string;
  previewText: string;
  fullMarkdown: string;
  brandConfig?: DynamicBlogBrandOptions;
}): string {
  const brandTitle = escapeEmailHtml(input.brandConfig?.newsletterName || "What The Resilience (WTR)");
  const brandFooter = escapeEmailHtml(input.brandConfig?.newsletterFooter || "MeshDefend · What The Resilience (WTR) · https://www.meshdefend.ai/");
  const accentHex = /^#[0-9a-fA-F]{6}$/.test(input.brandConfig?.newsletterAccentHex || "")
    ? input.brandConfig!.newsletterAccentHex!
    : "#0f172a";
  const safeSubject = escapeEmailHtml(input.subjectLine || `${brandTitle} | Issue #${input.issueNumber}`);
  const safePreview = escapeEmailHtml(input.previewText || "");
  const lines = (input.fullMarkdown || "").split(/\r?\n/);
  const blocks: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      blocks.push("</ul>");
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (trimmed === "---") {
      closeList();
      blocks.push('<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />');
      continue;
    }
    if (trimmed.startsWith("### ")) {
      closeList();
      blocks.push(`<h3 style="margin:18px 0 8px;font-size:14px;font-weight:700;color:#0f172a;">${formatInlineEmailMarkdown(trimmed.slice(4))}</h3>`);
      continue;
    }
    if (trimmed.startsWith("## ")) {
      closeList();
      blocks.push(`<h2 style="margin:22px 0 10px;font-size:16px;font-weight:700;color:#0f172a;border-bottom:1px solid #f1f5f9;padding-bottom:6px;">${formatInlineEmailMarkdown(trimmed.slice(3))}</h2>`);
      continue;
    }
    if (trimmed.startsWith("# ")) {
      closeList();
      blocks.push(`<h1 style="margin:0 0 12px;font-size:18px;font-weight:700;color:#0f172a;">${formatInlineEmailMarkdown(trimmed.slice(2))}</h1>`);
      continue;
    }
    if (trimmed.startsWith("> ")) {
      closeList();
      blocks.push(`<blockquote style="margin:12px 0;padding:10px 14px;background:#f8fafc;border-left:3px solid #0f172a;font-size:13px;color:#334155;font-style:italic;">${formatInlineEmailMarkdown(trimmed.slice(2))}</blockquote>`);
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        blocks.push('<ul style="margin:8px 0 14px;padding-left:20px;color:#334155;font-size:13px;line-height:1.6;">');
        inList = true;
      }
      blocks.push(`<li style="margin-bottom:6px;">${formatInlineEmailMarkdown(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
      continue;
    }
    closeList();
    blocks.push(`<p style="margin:0 0 12px;font-size:13px;line-height:1.65;color:#334155;">${formatInlineEmailMarkdown(rawLine)}</p>`);
  }
  closeList();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background-color:#f8fafc;color:#0f172a;margin:0;padding:16px;">
  <div style="display:none;font-size:1px;color:#f8fafc;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${safePreview}</div>
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <div style="background:${accentHex};color:#ffffff;padding:24px 32px;">
      <p style="margin:0 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#cbd5e1;">Issue #${input.issueNumber} · ${brandTitle}</p>
      <h1 style="margin:0;font-size:18px;font-weight:700;color:#ffffff;">${safeSubject}</h1>
    </div>
    <div style="padding:28px 32px;">
      ${blocks.join("\n      ") || '<p style="font-size:13px;color:#64748b;">Write newsletter content in the pad to preview email layout.</p>'}
    </div>
    <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 32px;font-size:11px;color:#64748b;text-align:center;">
      ${brandFooter}
    </div>
  </div>
</body>
</html>`;
}

export function generateNewsletterEmailHtml(input: {
  issueNumber: number;
  subjectLine: string;
  previewText: string;
  leadArticle: { title: string; markdown: string };
  marketSignals: Array<{ headline: string; domain: string; takeaway: string }>;
  brandConfig?: DynamicBlogBrandOptions;
}): string {
  const { issueNumber, subjectLine, previewText, leadArticle, marketSignals, brandConfig } = input;
  const brandName = escapeEmailHtml(brandConfig?.newsletterName || "What The Resilience (WTR)");
  const tagline = escapeEmailHtml(brandConfig?.newsletterTagline || "Business Recovery Readiness & Resilience Operations");
  const footerText = escapeEmailHtml(brandConfig?.newsletterFooter || "MeshDefend · What The Resilience (WTR) · https://www.meshdefend.ai/");
  const accentHex = /^#[0-9a-fA-F]{6}$/.test(brandConfig?.newsletterAccentHex || "")
    ? brandConfig!.newsletterAccentHex!
    : "#0f172a";

  const safeSubject = escapeEmailHtml(subjectLine || "What The Resilience Newsletter");
  const safePreview = escapeEmailHtml(previewText || "");
  const safeLeadTitle = escapeEmailHtml(leadArticle?.title || "Featured Article");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; color: #0f172a; margin: 0; padding: 0; }
    .wrapper { max-width: 600px; margin: 24px auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
    .header { background: ${accentHex}; color: #ffffff; padding: 24px 32px; }
    .header h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.5px; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #cbd5e1; }
    .body { padding: 32px; }
    .lead-box { background: #f8fafc; border-left: 3px solid ${accentHex}; padding: 16px 20px; margin-bottom: 24px; border-radius: 0 6px 6px 0; }
    .lead-box h2 { margin: 0 0 8px; font-size: 15px; font-weight: 600; color: #0f172a; }
    .lead-box p { margin: 0; font-size: 13px; line-height: 1.5; color: #475569; }
    .section-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: #64748b; margin: 28px 0 12px; border-bottom: 1px solid #f1f5f9; padding-bottom: 6px; }
    .signal-card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 14px; margin-bottom: 12px; }
    .signal-domain { font-family: monospace; font-size: 11px; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; color: #334155; }
    .signal-title { margin: 8px 0 4px; font-size: 13px; font-weight: 600; color: #0f172a; }
    .signal-desc { margin: 0; font-size: 12px; color: #64748b; line-height: 1.4; }
    .footer { background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 20px 32px; font-size: 11px; color: #94a3b8; text-align: center; }
  </style>
</head>
<body>
  <div style="display:none;font-size:1px;color:#f8fafc;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">
    ${safePreview}
  </div>
  <div class="wrapper">
    <div class="header">
      <h1>${brandName}</h1>
      <p>Issue #${issueNumber} · ${tagline}</p>
    </div>
    <div class="body">
      <div class="lead-box">
        <h2>${safeLeadTitle}</h2>
        <p>${tagline}</p>
      </div>

      <div class="section-title">Competitor Signals & Market Intelligence</div>
      ${marketSignals
        .map(
          (s) => `
        <div class="signal-card">
          <span class="signal-domain">${escapeEmailHtml(s.domain)}</span>
          <div class="signal-title">${escapeEmailHtml(s.headline)}</div>
          <p class="signal-desc">${escapeEmailHtml(s.takeaway)}</p>
        </div>`
        )
        .join("")}
    </div>
    <div class="footer">
      <p>${footerText}</p>
    </div>
  </div>
</body>
</html>`;
}

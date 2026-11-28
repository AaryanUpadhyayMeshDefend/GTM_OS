import type { LinkedInPost } from "../types/social.js";
import { createHash } from "node:crypto";
export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function firstString(...values: unknown[]) {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim() ?? "";
}

export function firstNumber(...values: unknown[]) {
  return values.find((value): value is number => typeof value === "number" && Number.isFinite(value)) ?? null;
}

export function reactionCountByType(type: string, ...values: unknown[]) {
  for (const value of values) {
    if (Array.isArray(value)) {
      const reaction = value.map(record).find((item) => firstString(item.type).toUpperCase() === type);
      const count = firstNumber(record(reaction).count);
      if (count !== null) return count;
    } else {
      const counts = record(value);
      const count = firstNumber(counts[type], counts[type.toLowerCase()]);
      if (count !== null) return count;
    }
  }
  return null;
}

export function firstDate(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) {
      const milliseconds = value < 1_000_000_000_000 ? value * 1000 : value;
      const date = new Date(milliseconds);
      if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
  }
  return "";
}

export function linkedinUrl(...values: unknown[]) {
  const value = firstString(...values);
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))
      ? url.toString()
      : "";
  } catch {
    return "";
  }
}

export function textList(value: unknown): string[] {
  if (typeof value === "string") return value.split(/[\s,]+/).filter(Boolean);
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [item];
    const object = record(item);
    const text = firstString(object.url, object.src, object.image_url, object.imageUrl, object.text);
    return text ? [text] : [];
  });
}

export function secureHttpsUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function normalizePost(value: unknown, searchKeyword = ""): LinkedInPost {
  const item = record(value);
  const author = record(item.author);
  const authorAvatar = record(author.avatar);
  const stats = record(item.stats);
  const posted = record(item.posted_at ?? item.postedAt);
  const content = record(item.content);
  const reactions = record(item.reactions);
  const comments = record(item.comments);
  const engagement = record(item.engagement);
  const mediaRecord = record(item.media);
  const searchInput = record(item.search_input ?? item.searchInput);
  const media = item.media ?? item.attachments ?? item.images ?? item.media_attachments ?? content.media ?? content.images ?? content.image ?? content.video;
  const authorName = typeof item.author === "string" ? item.author : "";
  const text = firstString(item.text, item.post_text, item.postText, typeof item.content === "string" ? item.content : null, content.text, content.description, item.description);
  const postUrl = linkedinUrl(item.post_url, item.postUrl, item.url, item.linkedin_url, item.linkedinUrl, item.shareUrl);
  const publishedAt = firstDate(posted.date, posted.timestamp, item.postedAtTimestamp, item.posted_at, item.postedAt, item.published_at, item.publishedAt, item.created_at, item.createdAt, item.date);
  const matchedQueries = textList(item.matchedQueries);
  const stableId = firstString(item.postId, item.activity_id, item.activityId, item.postUrn, item.full_urn, item.fullUrn, item.urn, item.id, postUrl)
    || createHash("sha256").update(`${publishedAt}\n${authorName}\n${text}`).digest("hex");
  const reactionTotal = firstNumber(stats.total_reactions, stats.totalReactions, stats.reactions, stats.likes, item.total_reactions, item.totalReactions, item.reaction_count, item.reactionCount, item.likes, reactions.total, reactions.count, engagement.reactions, engagement.totalReactions);
  return {
    id: stableId,
    author: firstString(author.name, author.full_name, author.fullName, item.author_name, item.authorName, authorName) || "LinkedIn member",
    authorHeadline: firstString(author.headline, author.job_title, author.jobTitle, item.author_headline, item.authorHeadline),
    authorCompany: firstString(author.company, author.company_name, author.companyName, item.author_company, item.authorCompany),
    authorProfileUrl: linkedinUrl(author.profile_url, author.profileUrl, author.url, item.author_url, item.authorUrl),
    authorAvatarUrl: secureHttpsUrl(firstString(authorAvatar.url, author.avatarUrl, author.profilePictureUrl, item.authorAvatarUrl, item.author_avatar_url)),
    text,
    postUrl,
    publishedAt,
    keyword: matchedQueries.join(", ") || firstString(searchInput.keyword, searchInput.query, typeof item.search_input === "string" ? item.search_input : null, item.keyword, item.search_keyword, item.searchKeyword, searchKeyword),
    reactions: reactionTotal,
    likes: firstNumber(stats.likes, stats.like_count, stats.likeCount, item.like_count, item.likeCount, item.likes, engagement.likes, engagement.likeCount)
      ?? reactionCountByType("LIKE", stats.reactions, item.reactions, engagement.topReactionTypes),
    comments: firstNumber(stats.comments, stats.comment_count, stats.commentCount, item.comments_count, item.commentsCount, item.comment_count, item.commentCount, typeof item.comments === "number" ? item.comments : null, comments.total, engagement.comments, engagement.commentCount),
    hashtags: textList(item.hashtags),
    mediaUrls: [...textList(media), ...textList(mediaRecord.images), ...textList(mediaRecord.videos)].map(secureHttpsUrl).filter(Boolean).slice(0, 5),
  };
}


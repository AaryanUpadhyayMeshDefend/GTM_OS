export type MatchMode = "any" | "all" | "phrase";
export type DateFilter = "" | "past-1h" | "past-24h" | "past-week" | "past-month";
export type SearchCriteria = {
  keyword: string;
  matchMode: MatchMode;
  sort_type: "relevance" | "date_posted" | "likes" | "comments";
  date_filter: DateFilter;
  scrape_until: string;
};
export type LinkedInPost = {
  id: string;
  author: string;
  authorHeadline: string;
  authorCompany: string;
  authorProfileUrl: string;
  authorAvatarUrl: string;
  text: string;
  postUrl: string;
  publishedAt: string;
  keyword: string;
  reactions: number | null;
  likes: number | null;
  comments: number | null;
  hashtags: string[];
  mediaUrls: string[];
};

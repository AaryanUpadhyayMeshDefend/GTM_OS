export type SavedPost = {
  post: {
    id: string; author: string; authorHeadline?: string; authorAvatarUrl?: string;
    text: string; postUrl: string; keyword: string; publishedAt?: string;
    likes: number | null; reactions: number | null;
  };
  note: string;
  savedAt: string;
  source?: string;
};

export type LibraryFilters = {
  search: string;
  source: string;
  author: string;
  keyword: string;
  withNotes: boolean;
  sort: "saved_desc" | "saved_asc" | "likes_desc" | "published_desc";
};
export const emptyLibraryFilters: LibraryFilters = {
  search: "", source: "all", author: "all", keyword: "all", withNotes: false, sort: "saved_desc",
};
export const referenceLimit = 10;
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const savedKeywords = (item: SavedPost) => [...new Set(item.post.keyword.split(",").map((term) => term.trim()).filter(Boolean))];
export const savedSource = (item: SavedPost) => item.source === "people-tracker" ? "people-tracker" : "social-intelligence";

export function filterSavedPosts(items: SavedPost[], filters: LibraryFilters) {
  const words = normalize(filters.search).split(/\s+/).filter(Boolean);
  const results = items.filter((item) => {
    if (filters.source !== "all" && savedSource(item) !== filters.source) return false;
    if (filters.author !== "all" && item.post.author !== filters.author) return false;
    if (filters.keyword !== "all" && !savedKeywords(item).includes(filters.keyword)) return false;
    if (filters.withNotes && !item.note.trim()) return false;
    const searchable = normalize(`${item.post.author} ${item.post.keyword} ${item.post.text} ${item.note}`);
    return words.every((word) => searchable.includes(word));
  });
  const date = (value: string | undefined) => Date.parse(value || "") || 0;
  return results.sort((a, b) => {
    if (filters.sort === "likes_desc") {
      const difference = (b.post.likes ?? b.post.reactions ?? 0) - (a.post.likes ?? a.post.reactions ?? 0);
      if (difference) return difference;
    }
    if (filters.sort === "published_desc") {
      const difference = date(b.post.publishedAt) - date(a.post.publishedAt);
      if (difference) return difference;
    }
    return (filters.sort === "saved_asc" ? date(a.savedAt) - date(b.savedAt) : date(b.savedAt) - date(a.savedAt))
      || a.post.id.localeCompare(b.post.id);
  });
}

export function addReferenceSelection(current: Set<string>, ids: string[]) {
  const next = new Set(current);
  for (const id of ids) {
    if (next.size >= referenceLimit) break;
    next.add(id);
  }
  return next;
}

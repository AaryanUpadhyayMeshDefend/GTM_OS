import assert from "node:assert/strict";
import { test } from "node:test";
import { addReferenceSelection, emptyLibraryFilters, filterSavedPosts, savedKeywords, type SavedPost } from "./saved-post-library.js";

const posts: SavedPost[] = Array.from({ length: 500 }, (_, index) => ({
  post: {
    id: `post-${index}`, author: `Author ${index % 5}`, text: index % 2 ? "Cyber recovery lessons" : "Board governance priorities",
    keyword: index % 2 ? "cyber recovery, resilience" : "governance", postUrl: "https://www.linkedin.com/posts/example",
    likes: index, reactions: null, publishedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
  },
  note: index % 7 === 0 ? "Useful for an operations briefing" : "",
  source: index % 2 ? "people-tracker" : "social-intelligence",
  savedAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
}));

test("500 saved posts can be searched across author, post, topic, and notes together", () => {
  const result = filterSavedPosts(posts, { ...emptyLibraryFilters, search: "author 3 CYBER operations", withNotes: true, source: "people-tracker", author: "Author 3", keyword: "cyber recovery" });
  assert.ok(result.length > 0);
  assert.ok(result.every((item) => item.post.author === "Author 3" && item.note && item.source === "people-tracker"));
  assert.equal(filterSavedPosts(posts, { ...emptyLibraryFilters, search: "no-such-post" }).length, 0);
  assert.equal(filterSavedPosts(posts, emptyLibraryFilters).length, 500);
  assert.equal(posts[0].post.id, "post-0", "Sorting must not mutate the saved library.");
});

test("sorting and filtering preserve selected references from other result pages", () => {
  const selected = new Set(["post-1", "post-300"]);
  const popular = filterSavedPosts(posts, { ...emptyLibraryFilters, sort: "likes_desc" });
  assert.equal(popular[0].post.id, "post-499");
  const next = addReferenceSelection(selected, popular.slice(20, 40).map(({ post }) => post.id));
  assert.equal(next.size, 10);
  assert.ok(next.has("post-1") && next.has("post-300"));
  assert.equal(selected.size, 2);
  assert.equal(addReferenceSelection(next, ["post-10"]).size, 10);
  assert.equal(filterSavedPosts(posts, { ...emptyLibraryFilters, sort: "saved_asc" })[0].post.id, "post-0");
});

test("legacy saved posts, missing engagement, and hyphenated search remain usable", () => {
  const legacy = { ...posts[1], source: undefined, savedAt: "", post: { ...posts[1].post, keyword: "resilience, resilience", likes: null, reactions: null } };
  const result = filterSavedPosts([legacy], { ...emptyLibraryFilters, source: "social-intelligence", search: "cyber-recovery", sort: "likes_desc" });
  assert.equal(result.length, 1);
  assert.deepEqual(savedKeywords(result[0]), ["resilience"]);
  assert.equal(filterSavedPosts([legacy], { ...emptyLibraryFilters, source: "people-tracker" }).length, 0);
});

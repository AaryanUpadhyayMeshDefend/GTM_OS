export type MatchMode = "any" | "all" | "phrase";

function normalizeSearchText(value: string) {
  return value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function searchPhrases(keyword: string) {
  return [...new Set(keyword.split(/[,\n]+/).map(normalizeSearchText).filter(Boolean))];
}

export function getMatchedKeywords(text: string, keyword: string, mode: MatchMode) {
  const content = ` ${normalizeSearchText(text)} `;
  const containsWord = (word: string) => content.includes(` ${word} `);
  if (mode === "phrase") return content.includes(` ${normalizeSearchText(keyword)} `) ? [keyword.trim()] : [];
  const phrases = searchPhrases(keyword);
  return phrases.filter(containsWord);
}

export function matchesKeywords(text: string, keyword: string, mode: MatchMode) {
  const phrases = searchPhrases(keyword);
  if (!phrases.length) return true;
  const matched = getMatchedKeywords(text, keyword, mode);
  if (mode === "all") return matched.length === phrases.length;
  return matched.length > 0;
}

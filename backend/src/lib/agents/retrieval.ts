// Text retrieval keeps drafting available when the API project has no embedding access.
export const useTextRetrieval = () => process.env.LINKEDIN_RETRIEVAL_MODE === "text";

export const textSearchQuery = (parameter: string) => `(SELECT to_tsquery('english', coalesce(string_agg(quote_literal(term), ' | '), ''))
  FROM (SELECT unnest(tsvector_to_array(to_tsvector('english', ${parameter}))) AS term LIMIT 32) words)`;

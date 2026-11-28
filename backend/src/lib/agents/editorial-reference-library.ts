// Editorial analyses only: these are neither factual evidence nor Tejas style samples.
export const editorialReferenceLibrary = [
  {
    source: "LinkedIn: Executive Thought Leadership playbook",
    url: "https://business.linkedin.com/content/dam/lem/business/en/advertise/agencies/pdfs/Executive_Thought_Leadership_on_LinkedIn.pdf",
    lesson: "Find a question at the intersection of relevant expertise, audience needs and something the market has not explained well. Develop a stance and its implications instead of repeating the prevailing narrative.",
    avoid: "Declaring a familiar statement contrarian, or manufacturing a controversial stance solely for attention.",
  },
  {
    source: "Phil Venables: Security product buying",
    url: "https://www.linkedin.com/posts/philvenables_security-product-buying-useful-article-on-activity-7510752106459508736-52Pp",
    lesson: "An argument becomes useful when it names the participants, what each decides and the conditions where the argument applies. Qualified observations can be stronger than sweeping claims. Relevant to leadership, marketing and buyer education.",
    avoid: "Borrowing the author's personal work history, copying the argument, or claiming every company buys the same way.",
  },
  {
    source: "Phil Venables: Technology waves and security",
    url: "https://www.linkedin.com/posts/philvenables_technology-waves-and-security-is-this-time-activity-7481742176566030336-QB-Q",
    lesson: "Explain a mechanism behind a broad trend. Distinguish component improvements from system-level interactions, then explain why that distinction changes an operating decision. Relevant to technical explanations and market commentary.",
    avoid: "Replacing a mechanism with fashionable abstractions, or treating an analogy as proof.",
  },
  {
    source: "Sanjay Katkar: CISO interview judgement",
    url: "https://www.linkedin.com/posts/sanjay-katkar-b09517_cybersecurity-quickheal-seqrite-activity-7464510558038335488-Ouaj",
    lesson: "A concrete situation can reveal a leadership standard more effectively than a list of virtues. Explain the choice, its consequence and the interpretation. Use first-person situations only when the user supplies or approves that experience; otherwise label an example as hypothetical.",
    avoid: "Invented interviews, invented executive anecdotes or copying another person's distinctive phrasing.",
  },
  {
    source: "LinkedIn: What is thought leadership?",
    url: "https://business.linkedin.com/advertise/resources/marketing-terms/thought-leadership",
    lesson: "Match depth and length to the reader and purpose. A short strong point and a detailed explanation can both work. Product-oriented writing should teach a relevant application rather than pile up feature claims.",
    avoid: "A universal word count, mandatory bullet list, forced question ending or unsupported product differentiation.",
  },
] as const;

export const editorialQualityRubric = `Use the reference library's editorial techniques, never its authors' voices or experiences. Assess each draft independently on:
1. Argument: Can the actual position be stated in one sentence? A topic label is not a position.
2. Reader gain: What can this audience understand, evaluate or decide after reading that it could not get from a generic introduction?
3. Development: Is there a specific mechanism, reasoned trade-off, supported detail or clearly hypothetical example that earns the conclusion?
4. Precision: Does the argument name the relevant conditions and limits without hiding behind empty caution?
5. Flow: Does every paragraph advance the idea, rather than restate the hook? Remove the final paragraph if it only repeats the preceding one.
6. Natural voice: Could a thoughtful executive comfortably say this aloud? Remove staged drama, inflated certainty, jargon without explanatory value and forced engagement bait.
7. Fit: Does the structure serve this particular genre and reader? Do not force every draft into an incident, decision-rights or contrarian template.
For a failed dimension, return the exact weak line and a concrete editorial correction through editorial_violations. Do not pass merely because the draft is factual, grammatically clean, short or well-formatted. These are qualitative judgements, not measured engagement predictions.`;

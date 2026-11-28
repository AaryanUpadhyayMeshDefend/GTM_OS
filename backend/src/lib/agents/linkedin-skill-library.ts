// Adapted from linkedin-skills by Sergey Bulaev (MIT): https://github.com/sergebulaev/linkedin-skills
// Formula skeletons, reference notes, reach caveats, and founder-angle recipes are retained for faithful use.
export const sourceHookFormulaRecipes = [
  {
    "id": "F1",
    "name": "Platform Risk Anaphora",
    "reference": "4,240 eng. Canonical draft: `01-platform-risk-anaphora`.",
    "skeleton": "{Platform1} can {restrict|shadowban|throttle} you {timing}.\n{Platform2} can {bad thing} for {reason}.\n\n[4-5 more anaphoric lines, escalating specificity]\n\nYou don't own {audience}. You don't own {feed}. You're renting {attention}.\n\n[Concrete horror anecdote with real number — \"I watched a friend lose 180k followers in an afternoon\"]\n\n[Reframe, stated as a plain sentence: what the real asset is. Do not bridge with \"Here's what most people miss\".]\n\nSo I changed how I work:\n— [tactic 1]\n— [tactic 2]\n— [tactic 3]\n\n[Metaphor close: \"castles on rented land vs roads\"]\n[Product mention as natural conclusion, one sentence, no pitch verbs]\n[Personal-audit question]",
    "why": "Loss aversion stacked 5x. Identity threat. Solution list earns the close.",
    "reachNote": "the anaphora run is a repetition device, so it is the one contrast/triple you get in this post (Density rule). The old \"Here's what most people miss\" bridge is on the 2026 AI-tell consensus lists [consensus]; state the reframe directly. Put the \"180k followers in an afternoon\" number in line 1 or 2 where possible: a specific number in the first line is +34% median likes [vendor]."
  },
  {
    "id": "F2",
    "name": "R.I.P. Category Obituary",
    "reference": "3,822 eng. Canonical draft: `02-rip-obituary`.",
    "skeleton": "R.I.P. {category}.\n\nCause of death: {specific mechanism + numbers}.\n\n[Concrete evidence, 2-3 paragraphs with dates and stats]\n\nI defended {old thing} publicly through most of 2025.\n\nIt worked. Until [pivotal event + date].\n\nHere's what actually changed under the hood:\n\n1. [Change 1 with stat]\n2. [Change 2 with stat]\n...\n6. [Change 6 with stat]\n\nThe winners in 2026 aren't {old-winner-type}. They're {new-winner-type}.\n\n[One-line philosophical close]",
    "why": "Status-threat + relief combo. Reframes \"I'm behind\" as \"the game changed.\" Removes shame, invites curiosity.",
    "reachNote": "the dated evidence and the six numbered changes are exactly the specifics that protect a post in 2026. \"The winners aren't X. They're Y.\" is an \"It's not X, it's Y\" contrast (-4.9% when it is the post's frame [vendor]); it is fine once as the close, so do not also open with one. \"Here's what actually changed under the hood\" sits mid-post, not in the opener, so the -4.3% \"Here's what/how\" opener penalty [vendor] does not apply; still, a plain \"Under the hood, six things changed:\" reads less templated."
  },
  {
    "id": "F3",
    "name": "Year-over-Year Pivot",
    "reference": "494 eng (3.74x baseline). Canonical draft: `03-year-over-year-pivot`.",
    "skeleton": "In {last year}, I {humble benchmark}.\n\nIn {this year}, I'm {transformational goal}.\n\n[Line 3: the first concrete number of the change, not \"Here's what actually changed.\"]\n\n[Vulnerable truth + specific numbers (12 → 1,000 posts)]\n[The identity reframe: \"the shift wasn't tools, it was identity\"]\n[3-beat imperative close]\n\n[Mirror question: \"What's your {last}→{this} pivot? One line below.\"]",
    "why": "Two-line hook carries 80% of the weight. Mirror CTA compounds engagement algorithmically.",
    "reachNote": "the two-line hook is number-first by construction (year + benchmark), which is the strongest 2026 opener signal (+34% median likes for a specific number in line 1 [vendor]). Line 3 used to be \"Here's what actually changed\": a \"Here's what/how\" line inside the hook window is -4.3% [vendor], so lead line 3 with the first real number instead. The mirror question belongs at the close, where a closing question is +3% [vendor]; never move it to line 1 (question-first is -34% median likes across all follower bands [vendor])."
  },
  {
    "id": "F4",
    "name": "Time-Anchor Confession",
    "reference": "1,519+ eng. Canonical draft: `04-time-anchor-confession`.",
    "skeleton": "{N} {days|months|years} ago, I stopped {behavior}.\n\n[Line 2: the first concrete consequence with a number, not \"Here's what happened.\" and never \"Let me be honest\" / \"Confession:\"]\n\n[2-year backstory of why the old behavior worked: concrete numbers]\n\n[The quiet cost, what it did to you internally]\n\nSo in {month} I stopped. [New behavior, 2-3 lines]\n\n[Metric dropped by N%. Expected worse.]\n\nWhat surprised me: [counterintuitive upside, specific wins]\n\n[One-line reframe: \"X attracts Y. Z attracts the right Y.\"]\n\n[Mirror question: \"What's something you stopped doing that quietly made your work better?\"]",
    "why": "Confession earns the room. Specific numbers kill the \"vibes\" energy. Close turns every commenter into a mini-confession.",
    "reachNote": "the confession hook is where manufactured vulnerability lands; tropes.fyi files it under \"false vulnerability\" and the 2026 AI-tell lists flag announced candor (\"Let me be honest\", \"Confession time\", \"Unpopular opinion\") [consensus]. The same data says the opposite about the real thing: \"Let's be honest\" followed by actual candor is +4.6% and genuine vulnerability is +7 to +10% [vendor]. So the rule is: the confession must be a specific, dated, uncomfortable fact (\"On 14 March I stopped answering DMs; replies fell 41%\"), with no candor announcement framing it, and the substance (numbers, what it cost) must follow inside the first 3 lines. Drop the old \"Here's what happened\" line 2 (-4.3% for \"Here's what/how\" in the hook window [vendor]). Keep the mirror question at the close (+3% [vendor]), never as the opener (-34% [vendor])."
  },
  {
    "id": "F5",
    "name": "Self-Proving Meta",
    "reference": "1,082 eng / 435 comments. Canonical draft: `05-self-proving-meta`.",
    "skeleton": "Most LinkedIn posts die in the first 30 minutes.\n\nNot because {common reason}. Because {real reason}.\n\n[Reveal the metric: \"reply latency in first 60 min = 3.4x reach\"]\n\nSo here's the test.\n\nFor the next 24 hours, I will {specific commitment}.\n\nYou do two things:\n1. [Low-bar action]\n2. [Verification action]\n\nIf the thesis is right, {outcome}.\nIf it's wrong, I owe you a post admitting it.",
    "why": "Claim is validated by reader action. Every comment is evidence. Public accountability hook.",
    "reachNote": "\"Most posts die in the first 30 minutes\" is a number-first opener (+34% [vendor]) and the 3.4x metric is the specific that carries it. \"Not because X. Because Y.\" is one \"It's not X, it's Y\" contrast (-4.9% as a repeated frame [vendor]); use it once. The \"You do two things: 1. 2.\" ask is a genuine test, not a comment-gate, but LinkedIn's March 2026 authenticity update targets any CTA that reads as reflexive engagement bait [platform]: make the two actions substantive (verify a number, report a result), never \"comment YES\" or \"like if you agree\"."
  },
  {
    "id": "F6",
    "name": "Comment-Gate Lead Magnet",
    "reference": "717-3,008 eng. Canonical draft: `06-comment-gate-leadmagnet`.",
    "skeleton": "[Authority number: \"We've helped creators publish 47,000+ posts in 14 months\"]\n\n[Pattern observation the authority earned]\n\nSo I turned that workflow into {N named items}. [Drop them into X, type one command, get the output.]\n\nWhat's inside:\n— [Item 1]\n— [Item 2]\n...\n— [Item 12]\n\nFree. No email wall. [Light scarcity — \"48 hours only, I'll DM the link personally\"]\n\n[Close with a real question about the reader's own workflow and say you'll send the bundle to everyone who answers it. Never \"Comment {keyword} to get it\".]",
    "why": "Capped reach but huge DM conversion. Named bundle + real authority = 300-800 comments if the bundle is genuine.",
    "reachNote": "comment-gate and engagement-bait CTAs are the explicit, named target of LinkedIn's March 2026 authenticity update, and since July 2026 readers can hit an \"AI slop\" report button that cuts a flagged post's views by roughly 40% [platform]. \"Comment X to get Y\" is the phrasing that gets reported. The surviving variant: a real, named deliverable that exists today; the authority number in line 1 (+34% for a specific number first [vendor]); the ask phrased as a genuine question about the reader's situation, with the bundle sent to whoever answers; or simply put the thing in the first comment and say so. If the post has no deliverable a reader would thank you for, do not ship it as F6 at all; use F8 Paid-vs-Free."
  },
  {
    "id": "F7",
    "name": "Odd-Precision Money Ledger",
    "reference": "1,755 eng (9.4x baseline). Canonical draft: `07-odd-precision-money`.",
    "skeleton": "{Odd, specific dollar number — \"$873.47\"}\n\n[1-line context of what this number covers]\n\nHere is every line item, from the ledger, nothing rounded:\n\n- {tool 1}: $X.YZ\n- {tool 2}: $X.YZ\n...\n\n[What the total replaces — \"$14,200 team cost\"]\n\n[The thing that surprised you — what broke, what worked]\n\n[Identity reframe close: \"Tradesmen flip houses, SEOs flip blogs, AI founders flip {X}\"]",
    "why": "Non-rounded numbers signal real accounting. Ledger is screenshot-bait. Dwell time stays high.",
    "reachNote": "an odd-precision number as the first line is the single largest positive first-line signal in the 2026 data, +34% median likes [vendor]. The line-item ledger also pushes the post past 1,000 chars and 20 sentences, both reach-positive (1.18x and 1.14x [crowd]). Nothing to demote; keep the numbers real (Never do list) and end with a P.S. if there is a follow-up (+7.5% [vendor])."
  },
  {
    "id": "F8",
    "name": "Paid-vs-Free Reversal",
    "reference": "550 eng (19.64x baseline, highest multiplier in the set). Canonical draft: `08-paid-vs-free-reversal`.",
    "skeleton": "I charge {audience} $X for {service}.\n\nScrew it. Today it's free.\n\nBelow is the exact {N-step} teardown I run before I'll take a client. It's called the {NAMED-FRAMEWORK}.\n\n[Block an hour, open X in one tab, Y in another, grade yourself honestly.]\n\n1. {STEP-1-NAME} — [actionable instruction with specific ratio or example]\n2. {STEP-2-NAME} — [actionable instruction]\n...\n7. {STEP-7-NAME} — [actionable instruction]\n\nThat's the {framework}. Run it today. Most {audience} find 3 fixes in the first 20 minutes.\n\n[Soft scarcity close: \"Want me to run {framework} on your profile personally? Connect + send me yours, I'll pick 5 this week.\"]",
    "why": "Reversal hook (price → free) creates pattern interrupt. Named framework signals proprietary thinking. Checklist drives saves (5x likes under 360Brew).",
    "reachNote": "\"I charge $X\" is a number-first line (+34% [vendor]) and the 7 named steps are the specifics that protect it. Two cautions. Each step must be a concrete instruction, not a \"Stop X, start Y\" imperative (that generic-advice frame is -6.7% vs the author's own baseline [vendor]). The soft-scarcity close (\"connect + send me yours\") is a real offer, not a comment-gate; keep it that way and never add \"comment READY\" on top [platform, March 2026 authenticity update]. A P.S. with the framework's one-line summary is a natural +7.5% [vendor]."
  },
  {
    "id": "F9",
    "name": "Curiosity-Gap Teaser",
    "reference": "306 eng (4.25x baseline). Canonical draft: `09-curiosity-gap-teaser`.",
    "skeleton": "Yesterday, our {system} did something.\n\nSomething we didn't program it to do.\n\n[Line 3, still inside the first 210 chars: the specific reveal, the concrete thing that happened, with a number or a name. The gap must close here, not after the \"see more\".]\n\n[One sensory anchor: \"I was watching the logs from my kitchen, half-reading, half-making coffee.\"]\n\n[Reframe: what it means for the category, one paragraph]\n\n[Sensory detail — \"held a cold cup of coffee for about ten minutes\"]\n\n[Philosophical close naming an unnamed feeling, ending with a question]",
    "why": "Line 1 is incomplete + line 2 deepens the gap = scroll-locked brain. Sensory anchor kills the AI-slop pattern detector.",
    "reachNote": "curiosity-gap teaser phrasing is on every 2026 AI-tell consensus list: \"here's what nobody tells you\", \"what most people miss\", \"this is where it gets interesting\", \"the real question is\" (Mollick mute list Apr 2026, Forbes/Jodie Cook May 2026, Bullshitology Sep 2026) [consensus], and the \"The result?\" / \"Plot twist:\" reveal bridge is -4.8% vs author baseline [vendor]. The device still works when the gap is specific (\"our scheduler did something\", not \"nobody tells you this\") and pays off within 2 lines: tease in lines 1-2, concrete reveal in line 3, before the fold. A gap that runs to the \"see more\" and resolves into a platitude is the pattern the report button was built for [platform]. Keep the closing question at the close (+3% [vendor]); never open with one (-34% [vendor])."
  },
  {
    "id": "F10",
    "name": "Contrarian + Historical Receipts",
    "reference": "3,083 eng. Canonical draft: `10-contrarian-historical`.",
    "skeleton": "{Sacred cow} has been dying since {year}.\n\n{Month Year} — {event}. \"{Death prediction.}\"\n{Month Year} — {event}. \"{Death prediction.}\"\n[6-9 total dated entries, each 1-2 lines]\n\nEvery quarter for N years. Every cycle: the same obituary. The same LinkedIn carousel.\n\nHere's the counterpunch.\n\n[Hard stat with source: \"$391B → $1.81T, 35.9% CAGR\"]\n[Second stat: \"the shippers grew 3-10x in the same window\"]\n\nWhat actually died wasn't {X}. It was {specific subset}. [2-3 lines of who.]\n\nWhat's thriving: {opposite subset with specifics}.\n\n[Binary identity close:]\nIf you're still {losing behavior}, you already lost.\nIf you're {winning behavior}, you already won.\n\n[Provocative question — \"What's the most embarrassing X-killed-Y prediction you remember?\"]",
    "why": "Receipt list is a dwell-time machine. Binary identity close forces commenters to pick a side publicly.",
    "reachNote": "the dated receipt list is the best 2026 armor there is (specifics, 20+ sentences at 1.14x, 1,000+ chars at 1.18x [crowd]). Two devices to ration: \"What actually died wasn't X. It was Y.\" is an \"It's not X, it's Y\" contrast (-4.9% as a repeated frame [vendor]) and the \"If you're still X, you already lost / If you're Y, you already won\" close is a second contrast plus a \"Stop X\" style imperative (-6.7% [vendor]). Use one of the two, not both, and write \"Here's the counterpunch\" as a plain \"The counterpunch:\". The provocative closing question is right where it should be (+3% [vendor]); opening with \"{Sacred cow} is dead?\" as a question would cost -34% [vendor]."
  },
  {
    "id": "F11",
    "name": "Emotional Cold-Open",
    "reference": "highest single post in the 2026 corpus (256k eng), but that reach came from a generic emotional reshare, not the format. Treat it as a ceiling, not a promise. Primary goal: **likes**. Validated pattern: `emotional-cold-open`.",
    "skeleton": "{One short line dropped into the emotional peak of a real story — the moment of breaking, loss, or impossible odds. No setup.}\n\n{Subject} had almost {given up / lost everything} after {the struggle}.\n\n[Mid-scene narrative — 3-6 short lines, present-tense, sensory. The reader is already inside the moment.]\n\n[The turn: what changed, who showed up, what it cost.]\n\n[One-line meaning, not a moral. Let the story carry it.]",
    "why": "Starting at the emotional peak (in medias res) skips the warm-up the scroll punishes. Raw feeling out-travels expertise in every vertical.",
    "reachNote": "genuine vulnerability is +7 to +10% [vendor]; manufactured stakes are the \"false vulnerability\" trope readers now report [consensus, platform]. The difference in the text is specifics: a date, a place, a number, a name in the first two lines. Never open the scene with a rhetorical question (\"Ever felt like giving up?\" is the -34% pattern [vendor]) and do not bridge to the turn with \"Plot twist:\" (-4.8% [vendor])."
  },
  {
    "id": "F12",
    "name": "Permission Slip",
    "reference": "29k eng, comment-heavy. Primary goal: **comments**. Validated pattern: `permission-slip`.",
    "skeleton": "I don't know who needs to hear this today, but {reassuring truth aimed at one anonymous reader}.\n\n[2-4 lines that make the reassurance specific and earned, not a platitude.]\n\n[A small, concrete permission: \"you're allowed to {X}\". ]\n\n[Soft close that invites the reader to self-identify.]",
    "why": "Anonymous second-person reassurance makes readers tag themselves in the comments (\"I needed this today\"). Comments over-index hard.",
    "reachNote": "no direct 2026 number for the \"I don't know who needs to hear this\" line, but it is the closest thing in the set to the generic-advice frames that now lose reach (\"Stop X, start Y\" -6.7%, \"It's not X, it's Y\" -4.9% [vendor]) and it sits on the formulaic-opener consensus lists [consensus] [inference]. The safe variant: the reassurance must carry one specific, dated fact from your own record (\"In 2024 I shipped nothing for 5 months and the company survived\"), and the \"you're allowed to X\" line must be a single permission, not a triple."
  },
  {
    "id": "F13",
    "name": "Bait-and-Switch Reversal",
    "reference": "195k eng (top of the Startups/Tech corpus). Primary goal: **likes**. Validated pattern: `bait-and-switch reversal`.",
    "skeleton": "Enough is enough. No more {beloved perk / standard practice} at {company / in my workflow}.\n\nWe're also cutting {second thing}.\n\n[Beat of suspense — let the reader assume bad news.]\n\n[The reveal: it's actually an upgrade. Here's what we replaced it with and why it's better.]\n\n[What the change really stands for — the value underneath.]",
    "why": "Fake bad news weaponizes loss aversion, then the positive reveal releases it. The whiplash is the engine.",
    "reachNote": "the whiplash structure is not penalized, but the reveal bridge is: \"Plot twist:\" and \"The result?\" are -4.8% vs author baseline [vendor]. Write the reveal as a plain declarative with a number (\"We replaced it with X. Cost: $0. Time saved: 4 hours a week.\"). Keep the cut specific (\"no more Friday standups\", not \"no more busywork\") so the setup does not read as generic advice (-6.7% for the \"Stop X, start Y\" class [vendor])."
  },
  {
    "id": "F14",
    "name": "Named Gratitude / Tribute",
    "reference": "109k eng, but from a celebrity tribute reshare. The format helps; the fame did the heavy lifting. Primary goal: **reposts**. Validated pattern: `named-gratitude`.",
    "skeleton": "To {Name}, {Name}, and {Name}: thank you for {the specific quality or thing they did}.\n\n[2-4 lines naming what each person or the group actually did. Specific, not generic praise.]\n\n[Why it mattered to you / to the work.]\n\n[One-line close that honors them, not you.]",
    "why": "Publicly naming real people invites everyone tagged or adjacent to repost and amplify. Celebrating others gets shared far more than self-promotion.",
    "reachNote": "no penalized device here; named real people are exactly the specifics 2026 rewards. Avoid the triple of three names each with a one-word quality (\"for the vision, the grit, the heart\" is the rule-of-three tell [consensus]); give each person one concrete act instead. Do not open with \"Who do you have to thank?\" (question-first, -34% [vendor])."
  },
  {
    "id": "F15",
    "name": "Explain-to-Kids Simplification",
    "reference": "23k eng, 2,184 reposts. Primary goal: **saves** (LinkedIn exposes no public save count, so the high repost count stands in as the save-worthiness proxy here, not a sign this is a repost formula). Validated pattern: `explain-like-im-5`.",
    "skeleton": "{Jargon term} explained to kids.\n\nExplanations for kids... and adults!\n\n{emoji} {TERM}: what does it stand for?\n{emoji} {first part} = {plain-language meaning}\n{emoji} {second part} = {plain-language meaning}\n[continue the scannable, emoji-anchored glossary]\n\n[One-line \"now you'll never forget it\" close.]",
    "why": "A scannable, emoji-anchored simplification of something dense is saved and reshared as a reference. Works for any jargon-heavy field (finance, law, medicine, engineering).",
    "reachNote": "line 1 is a statement, not a question; keep it that way (\"What is {TERM}?\" as an opener is the -34% pattern [vendor]). The glossary layout of short lines with blank lines between them is the recommended 2026 layout, not a tell [crowd]. A long glossary (20+ short sentences) also picks up the length lift (1.14x [crowd])."
  },
  {
    "id": "F16",
    "name": "Status-Strip Humility",
    "reference": "viral-tier on likes in the corpus (no exact count). Primary goal: **likes**. Validated pattern: `status-strip`.",
    "skeleton": "Outside, I get called {impressive titles like founder, CEO, investor}.\n\nAt home, none of that survives {the humbling moment}.\n\n[The scene that strips the status — a kid, a partner, a quiet failure.]\n\n[What the contrast taught you, in one or two lines.]",
    "why": "Trading prestige for relatability converts authority into warmth. Senior people get likes by showing the human under the title.",
    "reachNote": "\"Outside X / at home Y\" is a contrast frame; it is the post's one allowed contrast (Density rule), so the body must not add an \"It's not about titles, it's about Y\" line on top (-4.9% [vendor]). The humbling scene is genuine vulnerability when it is specific (+7 to +10% [vendor]) and false vulnerability when it is a generic \"my kid doesn't care about my LinkedIn\" [consensus]; put a real detail in it."
  },
  {
    "id": "F17",
    "name": "Controlled A/B Anecdote",
    "reference": "structural formula, no single source post. Primary goal: **comments**. Built for founder angle A9 (Delegation Line).",
    "skeleton": "{Action A} → {outcome A}.\n{The identical action, one variable changed} → {the opposite outcome B}.\n\nSame {constant 1}. Same {constant 2}. The only variable is {the one thing}.\n\n[What you first thought it meant — one line.]\n[The reframe: what the comparison actually reveals.]\n\n[Optional: the rule you now live by, one line.]\n[An operational question that makes the reader test their own variable.]",
    "why": "A controlled comparison reads as evidence, not opinion. When two situations differ by exactly one thing, the reader cannot argue the conclusion, only their own version of it, which is what drives real comments.",
    "reachNote": "two concrete outcomes with numbers in lines 1-2 is a number-first opener (+34% [vendor]) and the controlled comparison is specifics by construction. The one contrast in the post is the A/B itself; do not add \"It's not the tool, it's the brief\" as a second contrast line (-4.9% [vendor]); let the \"Same X. Same Y. The only variable is Z.\" line do that job. Operational closing question is +3% [vendor]."
  },
  {
    "id": "F18",
    "name": "False-Binary Dissolve",
    "reference": "structural formula, no single source post. Primary goal: **comments / reposts**. Built for founder angle A10 (Learning Gate).",
    "skeleton": "Everyone reaches for one of two answers to {problem}.\n\n{Option A}? {One line that kills it.}\n{Option B}? {One line that kills it.}\n\nBoth fail for the same reason: {the shared flaw}.\n\nSo we built a third option: {the synthesis}.\n\n[How it works — 2-3 concrete lines.]\n[The one-line principle that makes the third option obviously better.]\n[Question: how do you handle {problem} today — A, B, or something else?]",
    "why": "Naming and killing the two obvious options earns the right to the third. Readers who already tried A or B feel seen, and the closing question invites them to defend their own choice.",
    "reachNote": "\"Not A, not B, but C\" is the \"It's not X, it's Y\" frame at post scale (-4.9% vs author baseline when it is the whole post's move [vendor]) and \"Both fail for the same reason\" plus \"the third option\" is a triple. It survives when the third option is concrete (the 2-3 \"how it works\" lines with a number each) and it is the only contrast in the post: do not pair F18 with an F20 diverging-curves close in the same post, and do not open with \"{Option A} or {Option B}?\" (question-first, -34% [vendor]). The A/B/other closing question is right (+3% [vendor])."
  },
  {
    "id": "F19",
    "name": "Anecdote-Meets-Evidence Bridge",
    "reference": "structural formula, no single source post. Primary goal: **comments / saves**.",
    "skeleton": "[A small, first-person thing you noticed — one or two concrete lines.]\n\nI thought I'd discovered something. Turns out it was {measured / known} already:\n\n→ {evidence 1, with a number}\n→ {evidence 2, with a number}\n→ {evidence 3, with a number}\n\n[The line that names what the pattern really is.]\n\n[What you did about it — the decision, not the theory.]\n[Operational question: what would you do / never do here?]",
    "why": "A personal noticing earns attention; the evidence stack earns belief. The arrow-list is skimmable and screenshot-friendly, so it gets saved and quoted.",
    "reachNote": "the three-arrow evidence stack is specifics and it is the safe kind of triple (three sourced numbers, not three adjectives). Do not bridge into it with \"The result?\" or \"Here's what the data says\" (-4.8% and -4.3% respectively [vendor]); \"Turns out it was measured already:\" is already a plain bridge, keep it. Put the first-person noticing's number in line 1 (+34% [vendor])."
  },
  {
    "id": "F20",
    "name": "Diverging-Curves Close",
    "reference": "structural formula, no single source post. Primary goal: **reposts**. Often a *closing* move for F17/F18/F7 rather than a full-post hook; can also drive a short standalone post. Built for founder angle A10.",
    "skeleton": "[Setup: two things that look similar today.]\n\n{Approach A}: {what it does over time — grows / decays / heavies}.\n{Approach B}: {what it does over time — the opposite}.\n\n[Anchor it to a timeline: \"Month one, X. Month six, Y.\"]\n\n{One-line maxim contrasting the two trajectories.}",
    "why": "Two opposite trajectories on a time axis make an idea feel inevitable, and the maxim (\"a queue grows with headcount, a learning system shrinks\") is the repost trigger.",
    "reachNote": "the maxim is one contrast line (\"a queue grows, a learning system shrinks\"); that is the post's single allowed contrast (Density rule), so a post that already used F18's \"not A, not B\" or an \"It's not X, it's Y\" line should not add F20 on top (-4.9% for the repeated frame [vendor]). The \"Month one, X. Month six, Y.\" timeline anchor is the specific that keeps it from reading as a generic maxim. As a standalone short post it will miss the 1,000-char lift (1.18x [crowd]); accept that or use it as a close."
  }
] as const;

export const sourceFounderAngleRecipes = [
  {
    "id": "A1",
    "name": "Reprice the Category",
    "tension": "Outsiders value you by the box they put you in. Founders lose the most value to a lazy label (\"agency\", \"consultancy\", \"wrapper\", \"feature\").",
    "when": "Repositioning for investors or premium buyers. Anytime the market underrates the *mechanism* behind what you sell.",
    "goalFormula": "reposts · **Formula:** F10 Contrarian + Historical Receipts, or F2 R.I.P.",
    "formulaIds": [
      "F10",
      "F2"
    ],
    "skeleton": "Everyone calls what we do {low-status label}.\n\nThat label sets the price. And the price is wrong.\n\nBecause {the mechanism} means it behaves like {high-status category}:\n— {property 1 that the higher category has}\n— {property 2}\n— {property 3}\n\n{The one-line reframe that changes how it should be valued.}",
    "why": "You are not bragging, you are correcting a category error. That reads as insight, and the people who care about valuation (investors, acquirers, senior operators) share category-correction posts to look sharp.",
    "trap": "The mechanism has to be real and specific. \"We use AI\" is not a reprice. \"The work compounds into reusable code, so it scales like software, not like headcount\" is."
  },
  {
    "id": "A2",
    "name": "Content Became Pipeline",
    "tension": "Posting feels like shouting into a void. The truth is that one post read by one right person can outweigh a year of reach.",
    "when": "You have a concrete story where something you published turned into a relationship, a hire, or a deal — especially one that did *not* go viral.",
    "goalFormula": "likes / comments · **Formula:** F9 Curiosity-Gap or F11 Emotional Cold-Open",
    "formulaIds": [
      "F9",
      "F11"
    ],
    "skeleton": "{A post / comment / channel} I almost didn't publish turned into {concrete outcome}.\n\nIt didn't go viral. {low reach number} people saw it.\n\nBut one of them was {the role that mattered}. They {what they did next}.\n\n[What that taught you about what content is actually for.]",
    "why": "It quietly reframes \"content\" as relationship infrastructure, which is the founder's real reason to post. It gives permission to people whose posts \"don't perform\" to keep going.",
    "trap": "Do not turn it into a flex about the deal size. The point is the mechanism (right reader > big reach), not the trophy."
  },
  {
    "id": "A3",
    "name": "Audience of One",
    "tension": "Writing for everyone reaches no one. Founders are told to \"provide value to your audience\" when the highest-ROI move is writing for a single named person.",
    "when": "You want a specific person or company to notice you. Great as a tactical, teach-by-showing post.",
    "goalFormula": "saves · **Formula:** F5 Self-Proving Meta or F7 Odd-Precision Money",
    "formulaIds": [
      "F5",
      "F7"
    ],
    "skeleton": "I wrote this post for exactly one person.\n\nNot \"founders\". Not \"operators\". One {role} at {kind of company}.\n\nI named {their specific thing}. I referenced {the detail only they would clock}.\n\n{What happened — they responded / connected / reshared, and so did {adjacent people}.}\n\nThe lesson: a post aimed at one person is read by a hundred. A post aimed at everyone is read by no one.",
    "why": "It is a rare tactic stated plainly, so people save it. And it models the behavior — a post about writing for one person *is* itself a post that some specific reader will feel was written for them.",
    "trap": "Only publish this after it worked, or run it as an explicit experiment (\"watch me try this\"). Claiming a result you did not get is the fastest way to lose credibility with the exact narrow audience you want."
  },
  {
    "id": "A4",
    "name": "The Scarce-Shots Math",
    "tension": "Founders chase impressions when their actual constraint is a tiny number of high-stakes attempts. A long sales or fundraising cycle means you get two or three real swings, not infinite reach.",
    "when": "Explaining why you optimize differently from creators. Talking to other founders about focus.",
    "goalFormula": "comments · **Formula:** F10 Contrarian or F4 Time-Anchor Confession",
    "formulaIds": [
      "F10",
      "F4"
    ],
    "skeleton": "My {sales / fundraising} cycle is {N months}. My runway gives me room for {M} of them.\n\nThat is {M} real attempts. Not infinite reach. {M}.\n\nSo I stopped optimizing for {vanity metric}.\n\nI started {the targeted move: writing for named accounts, warming specific rooms, whatever your version is}.\n\nWhen you have {M} shots, {the principle you now live by}.",
    "why": "It reframes the whole reach-vs-relationship debate with a number, which invites other founders to argue their own math in the comments. Contrarian + concrete = comment engine.",
    "trap": "Keep it about strategy, not despair. \"I only get two shots\" should land as clarity, not panic."
  },
  {
    "id": "A5",
    "name": "The Unglamorous Bet",
    "tension": "The feed celebrates launches and raises. The real founder story is usually the boring, unloved thing you took over or stuck with when everyone else saw a reason to pass.",
    "when": "You have a turnaround, an acquisition of something small, or a slow compounding win. Especially powerful against a feed full of overnight-success theater.",
    "goalFormula": "reposts · **Formula:** F7 Odd-Precision Money Ledger or F3 Year-over-Year Pivot",
    "formulaIds": [
      "F7",
      "F3"
    ],
    "skeleton": "{The thing} started at {tiny or broken starting state — a real number}.\n\nEveryone saw {the obvious reason to pass}.\n\nI saw {the one asset nobody was pricing}.\n\n{N months} later: {the current state — a real number}.\n\nThe unglamorous truth: {the reframe about patience / unloved bets / boring compounding}.",
    "why": "Anti-hype is itself a differentiator in 2026. A specific starting number (\"13 users\", \"$0 MRR\", \"a codebase nobody would touch\") makes it credible, and the maxim close makes it repostable.",
    "trap": "Real numbers only. A vague \"we started from nothing\" kills it. The smaller and odder the starting number, the stronger the post."
  },
  {
    "id": "A6",
    "name": "The Limit of Delegation",
    "tension": "Founders can now offload almost everything to agents and hires. But there is a core of judgment that cannot be transferred, and pretending otherwise produces averaged, forgettable output.",
    "when": "You have a real point of view on what AI or a team can and cannot absorb. Pairs naturally with building in public.",
    "goalFormula": "comments (reflective register) · **Formula:** F4 Confession or F9 Curiosity-Gap",
    "formulaIds": [
      "F4",
      "F9"
    ],
    "skeleton": "I have delegated {list — drafting, scheduling, research, first-pass everything} to {agents / team}.\n\nIt is faster and more reliable than I am at all of it.\n\nBut there is one thing it cannot do: {the un-transferable judgment}.\n\n{The concrete moment where you felt the gap.}\n\nHalf the meaning was never in the {artifact}. It was in {who decides what matters}. That half does not transfer.",
    "why": "It is a genuinely open question in 2026, so people argue it in the comments — the good kind of argument, where readers bring their own line between what they will and won't hand off.",
    "trap": "Do not resolve it too neatly. The power is in naming a real limit, not in selling a tidy answer."
  },
  {
    "id": "A7",
    "name": "Designed Serendipity",
    "tension": "Systems that optimize for a metric converge to sameness. Founders who want a distinctive product or voice have to engineer surprise on purpose, without tipping into chaos.",
    "when": "Product philosophy posts. Explaining why \"more optimization\" is the wrong instinct.",
    "goalFormula": "comments · **Formula:** F10 Contrarian or F5 Self-Proving Meta",
    "formulaIds": [
      "F10",
      "F5"
    ],
    "skeleton": "Optimize everything and you get {the averaged, safe, forgettable result}.\n\nThe best {conversations / products / ideas} come from the unpredictable part.\n\nSo I built in {a deliberate randomness mechanism} — with one rule: {the constraint that keeps it from becoming noise}.\n\n{What it produced that pure optimization never would.}\n\nRandomness is not the opposite of a system. Controlled randomness is the system.",
    "why": "It is a counter-intuitive product take with a clean maxim. Founders and builders debate it because it cuts against the optimize-everything default.",
    "trap": "Give the constraint, not just the chaos. \"Add randomness\" is naive; \"add randomness inside these guardrails\" is a design principle."
  },
  {
    "id": "A8",
    "name": "The Evasive-Sentence Test",
    "tension": "Most output — from people and from AI — is polished, useful, and quietly dodges the thing that actually matters. A founder's real edge is refusing that.",
    "when": "Quality/craft posts. Explaining your standard, your review bar, or what makes your product different.",
    "goalFormula": "comments / saves · **Formula:** F4 Confession or F15 Explain-to-Kids",
    "formulaIds": [
      "F4",
      "F15"
    ],
    "skeleton": "There is a kind of sentence that is technically correct and spiritually evasive.\n\nPolished. Efficient. Useful. And it skips the part that matters.\n\n{A short concrete example of one.}\n\nMy test: {the specific question you ask to catch it}.\n\nIt is slower. It is also the whole product.",
    "why": "It names a feeling everyone has had but few have articulated, which is exactly what earns saves and \"this is it\" comments. It also signals a high bar without bragging.",
    "trap": "Show the example. Talking about evasive sentences in only abstract terms is itself an evasive sentence, and readers will feel it."
  },
  {
    "id": "A9",
    "name": "The Delegation Line",
    "tension": "A founder now operates through agents that can act under their name. Where is the line between what the machine may do as you and what stays human forever?",
    "when": "You have a real policy for this. Strong for anyone building or using AI agents in their own workflow.",
    "goalFormula": "comments · **Formula:** F17 Controlled A/B Anecdote (see `hook-formulas.md`)",
    "formulaIds": [
      "F17"
    ],
    "skeleton": "{An action, done by the machine} → {outcome}.\n{The same action, done visibly by me} → {the opposite outcome}.\n\nSame {constant}. Same {constant}. The only thing that changed was {who appeared to be acting}.\n\nSo I drew a line.\n\nThe agent may {list of allowed acts}.\nIt may never {the acts that stay human — apologies, hard news, the real ask}.\n\n{The one-line rule of thumb.}\nWhat would you never let an agent do as you?",
    "why": "The controlled comparison reads as proof, and the closing question is genuinely operational — people answer it with their own line, which drives real comments rather than emoji.",
    "trap": "The two situations must differ by exactly one variable. If you change two things, it is an anecdote, not evidence."
  },
  {
    "id": "A10",
    "name": "The Learning Gate",
    "tension": "Scaling a team's public output (advocacy, hiring, sales) without either a bottleneck or a brand blowup. Both obvious answers fail.",
    "when": "You have designed, or want to argue for, a governance approach that gets lighter over time instead of heavier.",
    "goalFormula": "comments / reposts · **Formula:** F18 False-Binary Dissolve + F20 Diverging-Curves close",
    "formulaIds": [
      "F18",
      "F20"
    ],
    "skeleton": "Everyone reaches for one of two answers to {scaling output safely}.\n\n{Ban it}? {One line on why that just pushes it underground.}\n{Review everything}? {One line on why that collapses at scale.}\n\nBoth fail for the same reason: {the shared flaw}.\n\nThe third option: {a gate / process that learns from each decision}.\n\nMonth one, {high oversight}. Month six, {low oversight — only the genuinely new cases}.\n\nA review queue grows with headcount. A learning system shrinks.",
    "why": "The false-binary setup earns the third option, and the diverging-curves close (\"grows vs shrinks\") is a quotable maxim that gets reshared by operators who feel the pain.",
    "trap": "The two rejected options must be the ones your reader would actually try. A strawman binary reads as a sales trick."
  }
] as const;

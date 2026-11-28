// Signatures from the pinned upstream library; text tasks do not require Python.
export const integrationCatalog = {
  "parse_linkedin_url": {
    "signature": "(url: 'str') -> 'ParsedLinkedInUrl'",
    "description": "Parse any LinkedIn post or comment URL into structured URNs.\n\n>>> p = parse_linkedin_url(\"https://www.linkedin.com/posts/<author-handle>_activity-<id>\")\n>>> p[\"post_activity_id\"]\n'7448808898326654978'\n>>> p[\"post_urn\"]\n'urn:li:activity:7448808898326654978'\n>>> p[\"url_type\"]\n'post'"
  },
  "render_approval_card": {
    "signature": "(*, kind: 'str', preview_text: 'str', target_url: 'Optional[str]' = None, reaction_type: 'Optional[str]' = None, char_count: 'Optional[int]' = None, extra_context: 'Optional[dict]' = None) -> 'str'",
    "description": "Format a standardized approval card for the user to review.\n\nThe card MUST contain:\n- What the action is (post / comment / reply / reaction)\n- The full preview text\n- Target URL if applicable\n- A clear prompt: \"reply YES to post or suggest edits\""
  },
  "publish": {
    "signature": "(kind: 'PublishKind', draft_text: 'str', target_url: 'str', **kwargs: 'Any') -> 'Optional[dict]'",
    "description": "Dispatch a draft to the active backend.\n\nOne call replaces the 10-line \"On approval — adapt to the active backend\"\nblock that skills used to inline. Routes to publora / manual / diy\nbased on `active_backend()`.\n\nArgs:\n    kind: \"comment\" | \"reply\" | \"post\".\n    draft_text: The approved draft body.\n    target_url: Where the draft will land (post URL for comments/replies,\n        composer URL for new posts). Used in manual-mode copy-paste output.\n    **kwargs: Backend-specific payload. For publora:\n        - comment: post_urn, platform_id, reaction_type (optional)\n        - reply:   post_urn, platform_id, parent_comment, reaction_type (optional)\n        - post:    platforms, scheduled_time (optional), media_urls (optional)\n        (`message` / `content` come from `draft_text`.)\n\nReturns:\n    - publora: dict from PubloraClient (comment/post payload).\n    - manual:  dict with `{\"mode\": \"manu"
  },
  "unpublish": {
    "signature": "(post_group_id: 'Optional[str]' = None, **kwargs: 'Any') -> 'Optional[dict]'",
    "description": "Cancel a draft or scheduled post before it goes out.\n\nThe counterpart to `publish(kind=\"post\", ...)`. That call returns a\n`postGroupId`; pass it here to call the post back. Skills should surface\nthis whenever a user reconsiders after approving, since on the publora tier\nthe post is already queued on Publora's side and nothing in the bundle\notherwise takes it down.\n\n**It cannot take down a post that already went out, and the name oversells\nthat.** Once a post is live, Publora answers 409 `POST_IS_PUBLISHED` and\n`PubloraClient.delete_post` refuses before even asking. That is deliberate\non both sides: deleting the record of a live post destroys its media and its\nstats while the post stays up on LinkedIn. A live post comes down on\nLinkedIn, by hand. Same for 409 `POST_HAS_LIVE_CONTENT` (part of a\nmulti-platform group is already out) and `POST_IS_PROCESSING` (it is being\nsent right now, so tr"
  },
  "repost": {
    "signature": "(post_url: 'str', commentary: 'Optional[str]' = None, **kwargs: 'Any') -> 'Optional[dict]'",
    "description": "Reshare an existing LinkedIn post via the active backend.\n\nResolves the reshare `parent` URN from Apify (prefers `shareUrn`, so it is\ncorrect even when the activity id differs from the share id), refuses posts\nthe author disabled resharing on (`canShare` is False), then reshares with\noptional `commentary`. This is the reshare analogue of `publish()`.\n\nArgs:\n    post_url: URL of the ORIGINAL post to reshare.\n    commentary: Optional text above the reshare (<=3000 chars). Omit for a\n        plain reshare.\n    **kwargs: `parent` (skip Apify and pass the URN directly), `platform_id`,\n        `visibility` (\"PUBLIC\" | \"CONNECTIONS\").\n\nReturns:\n    - publora: dict from PubloraClient (`result[\"reshare\"][\"id\"]` is the new URN).\n    - manual:  `{\"mode\": \"manual\", \"message\": <copy-paste block>}`.\n    - diy:     `{\"mode\": \"diy\", ...}`.\n    - `{\"mode\": \"error\", \"message\": ...}` if the post cannot be "
  },
  "illustrate": {
    "signature": "(prompt: 'str', kind: 'str' = 'post', *, aspect_ratio: 'Optional[str]' = None, model: 'Optional[str]' = None, resolution: 'str' = '1K', overlay: 'Optional[dict[str, Any]]' = None, **kwargs: 'Any') -> 'dict[str, Any]'",
    "description": "Generate an illustration via the active image backend.\n\nThis is the image analogue of `publish()`. On success with a Pixfaro key it\nreturns the hosted URL, which you pass straight to\n`publish(\"post\", text, url, media_urls=[result[\"url\"]])`.\n\nArgs:\n    prompt: The image description (1-4000 chars).\n    kind: Semantic size hint mapped via ILLUSTRATION_ASPECTS\n        (post/portrait/carousel/quote/wide/thumbnail/story/cover).\n    aspect_ratio: Explicit \"w:h\" override (wins over `kind`).\n    model: Pixfaro model id. Defaults to nano-banana-2 (balanced). Use\n        gemini-flash-lite for cheap high volume, gemini-pro-image for\n        text-heavy premium (PREMIUM_MODELS bill more - ask before using).\n    resolution: \"1K\" | \"2K\" | \"4K\".\n    overlay: Pixel-exact branding composite {text|logo_id, position,\n        opacity, font, color}. Feed brand fields from the Voice & Brand\n        Profile so e"
  },
  "illustrate_set": {
    "signature": "(prompts, **kwargs) -> 'list[dict[str, Any]]'",
    "description": "Generate several illustrations for a LinkedIn multi-image grid post.\n\nLinkedIn supports up to 10 images in one post (a grid layout, not a swipeable\ncarousel). Pass 2-10 prompts; get back a list of `illustrate()` results in\norder. Collect the pixfaro URLs and attach them all in one publish:\n\n    shots = illustrate_set([p1, p2, p3], kind=\"wide\", overlay=brand)\n    urls = [s[\"url\"] for s in shots if s.get(\"url\")]\n    publish(\"post\", text, target, media_urls=urls)\n\nEach item is a normal `illustrate()` dict (pixfaro or manual). `kwargs` are\nforwarded to every `illustrate()` call (kind, aspect_ratio, model, overlay,\nresolution). Note LinkedIn cannot mix images with video in one post."
  },
  "refine": {
    "signature": "(image_id: 'str', instruction: 'str', *, model: 'Optional[str]' = None, aspect_ratio: 'Optional[str]' = None, resolution: 'Optional[str]' = None, overlay: 'Optional[dict[str, Any]]' = None, **kwargs: 'Any') -> 'dict[str, Any]'",
    "description": "Iteratively edit a prior illustration by its `id` (not URL).\n\nPass the `id` returned by `illustrate()` (or a previous `refine()`) plus a\nnatural-language `instruction` (\"make the sky darker\", \"swap the headline\").\nCheaper and more on-brand than regenerating. Omit `aspect_ratio`/`resolution`\nto keep the source shape and billing tier.\n\nReturns the same shape as `illustrate()` (pixfaro) or a manual message."
  },
  "available_models": {
    "signature": "() -> 'Optional[list[dict[str, Any]]]'",
    "description": "Live Pixfaro model catalog (id, best_for, latency, price tiers).\n\nReturns None only in manual mode, where there is genuinely no catalog to\nshow. A configured-but-failing key raises instead: an expired token and an\nabsent one used to be indistinguishable here, both returning None, so the\nagent reported \"no catalog\" when the real answer was \"your key is\nrejected\". Callers wanting the old behaviour can catch PixfaroError."
  },
  "card": {
    "signature": "(template: 'str', slots: 'dict[str, Any]', *, size: 'Optional[str]' = None, style: 'Optional[Any]' = None, overlay: 'Optional[Any]' = None, **kwargs: 'Any') -> 'dict[str, Any]'",
    "description": "Render a design template via the active image backend.\n\nThe template analogue of `illustrate()`: returns the same result dict, so\nthe URL flows straight into `publish(..., media_urls=[r[\"url\"]])`. Discover\ntemplates + slots with `available_templates()`.\n\nArgs:\n    template: Template id (e.g. \"quote-card\", \"post-card\").\n    slots: Slot values keyed by slot name. Text slots `name`/`handle` and\n        the `avatar` image slot accept \"default\" to pull from the account's\n        Pixfaro brand identity.\n    size: Template size id (\"1:1\", \"4:5\", \"16:9\", \"og\"); server default\n        when omitted.\n    style: \"auto\" (server rotates looks between calls), \"brand\", or an\n        explicit {palette, font, layout, shadow} dict.\n    overlay: Corner overlay dict as in `illustrate`, or \"default\" for the\n        account's saved brand kit."
  },
  "quote_card": {
    "signature": "(quote: 'str', *, name: 'Optional[str]' = None, handle: 'Optional[str]' = None, avatar: 'Optional[str]' = None, size: 'str' = '1:1', style: 'Optional[Any]' = None, **kwargs: 'Any') -> 'dict[str, Any]'",
    "description": "Render the pulled hook line as a typeset quote-card.\n\nSugar over `card(\"quote-card\", ...)` — the common LinkedIn case. Put the\nHOOK LINE here rather than into an `illustrate` prompt or overlay: the\ntemplate typesets it, so long lines wrap and stay sharp.\n\n`name`/`handle`/`avatar` are optional attribution; pass \"default\" to pull\nthem from the account's Pixfaro brand identity. `quote` is capped at 280\nchars by the template."
  },
  "available_templates": {
    "signature": "() -> 'Optional[list[dict[str, Any]]]'",
    "description": "Live Pixfaro template catalog (id, slots, sizes, price), or None in\nmanual mode / on error. The catalog endpoint is public and free."
  },
  "fetch_post": {
    "signature": "(post_url: 'str', *, force_refresh: 'bool' = False) -> 'dict[str, Any]'",
    "description": "Return the post body, author, and engagement stats for one post.\n\nArgs:\n    post_url: Any of LinkedIn's three URN URL shapes works.\n    force_refresh: If True, bypass cache and re-fetch from Apify.\n\nReturns:\n    Dict with keys: text, authorName, authorProfileUrl, urn, shareUrn,\n    canShare, url, numLikes, numComments, numShares, postedAtISO, plus\n    extra metadata. `shareUrn` is the reshare parent URN\n    (`urn:li:share:*` / `urn:li:ugcPost:*`). `postedAtISO` carries the\n    actor's object (`{timestamp, date}`) rather than an ISO string, which\n    the name suggests and no caller currently relies on."
  },
  "fetch_post_comments": {
    "signature": "(*, post_id: 'str', max_items: 'int' = 20, sort_order: 'str' = 'most relevant', scrape_replies: 'bool' = False, force_refresh: 'bool' = False) -> 'list[dict[str, Any]]'",
    "description": "Return comments and their replies on a post.\n\nArgs:\n    post_id: Activity ID, ugcPost ID, or full post URL.\n    max_items: Cap on comments returned. The actor's schema caps `limit`\n        at 100, so a larger number is clamped rather than honoured.\n    sort_order: \"most relevant\" or \"most recent\". We default to the\n        former, against the actor's own default, because a busy post's\n        newest comments carry no replies at all: measured on a post with\n        514 comments, the newest 20 held zero reply threads while the 20\n        most relevant held five. Every caller in this bundle needs the\n        thread structure, so \"most recent\" would quietly return none.\n        Pass it explicitly when the user asks for the newest.\n    scrape_replies: Accepted and ignored. The actor has no such input;\n        replies come back either way, in each comment's `replies` list.\n        Kept so exis"
  },
  "fetch_user_recent_comments": {
    "signature": "(*, username: 'str', result_limit: 'int' = 30, force_refresh: 'bool' = False) -> 'list[dict[str, Any]]'",
    "description": "Return a user's most recent comments across LinkedIn.\n\n`result_limit` is clamped to the actor's schema maximum of 3000."
  },
  "fetch_post_engagers": {
    "signature": "(*, post_url: 'str', max_items: 'int' = 50, types: 'Sequence[str]' = ('likers', 'commenters'), force_refresh: 'bool' = False) -> 'list[dict[str, Any]]'",
    "description": "Return the people who liked or commented on a post.\n\nThe actor takes a required `type` and answers for that one audience per\nrun, defaulting to `likers`. Omitting it, as this client did until\nv1.1.2, quietly returned likers only while the docstring and\n`linkedin-engager-analytics` both promised commenters too.\n\nArgs:\n    post_url: The post to read.\n    max_items: Cap on records returned in total, not per type. The\n        budget is split evenly across `types`, so the cost of a call\n        does not change with how many audiences it asks for.\n    types: Which audiences to fetch, from `ENGAGER_TYPES`. One actor run\n        is billed per entry.\n    force_refresh: Bypass cache."
  },
  "list_platform_connections": {
    "signature": "() -> 'list[dict[str, Any]]'",
    "description": "Every channel this key can post to, with its `platformId`.\n\nThe id is the second half of a working Publora setup and the half people\nmiss: a key with no platform id behaves exactly like no key at all. It is\nalso derivable from the key, which is why `resolve_linkedin_platform_id`\nbelow asks rather than making the user copy it out of the dashboard."
  },
  "get_post": {
    "signature": "(*, post_group_id: 'str') -> 'dict[str, Any]'",
    "description": "Read one post group: status, platforms, scheduled time, children."
  },
  "delete_post": {
    "signature": "(*, post_group_id: 'str', allow_live: 'bool' = False) -> 'dict[str, Any]'",
    "description": "Delete a draft or scheduled post by its `postGroupId`.\n\n`postGroupId` is what `create_post` returns. This is the only way to\ncancel a post the skills have scheduled: without it an approved-then-\nreconsidered post can only be stopped from the Publora dashboard.\n\nNote the path shape. Deletion is `DELETE /delete-post/<id>`, with the id\nin the path and no body, unlike `delete_comment`, which is a DELETE to a\nplural collection with a JSON body. A post group that is already gone\nreturns HTTP 404 (\"Post group not found\"), which surfaces here as a\n`PubloraError` rather than a silent success, so callers can tell \"I\ndeleted it\" from \"it was not there\".\n\nThe status is read first, and a group whose content is already live is\nrefused unless `allow_live=True`. Failed lookups and any status other\nthan draft or scheduled also refuse deletion. Publora's dashboard\nrefuses the same thing, but the public en"
  },
  "delete_comment": {
    "signature": "(*, post_urn: 'str', comment_id: 'str', platform_id: 'str') -> 'dict[str, Any]'",
    "description": ""
  },
  "create_reaction": {
    "signature": "(*, post_urn: 'str', platform_id: 'str', reaction_type: 'str' = 'LIKE') -> 'dict[str, Any]'",
    "description": ""
  }
} as const;

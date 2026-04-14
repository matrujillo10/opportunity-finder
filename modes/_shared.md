# Shared conventions for opportunity-finder modes

All modes in this directory follow the conventions below. User-specific customizations go in `modes/_profile.md`, never in this file or any other system-layer mode.

## File naming

- Opportunity files: `opportunities/{###}-{slug}-{YYYY-MM-DD}.md`
  - `{###}` = next integer, 3-digit zero-padded, max existing + 1
  - `{slug}` = lowercase, dash-separated, max ~40 chars, derived from the title
  - `{YYYY-MM-DD}` = creation date
- Feed entries use the format produced by `merge-feed.mjs` (`### {title}` followed by a metadata list and a blockquote).

## Source identifiers

Every feed item has a stable `source_id`:

- Reddit: `reddit:{t3_id}` (e.g., `reddit:t3_1abcdef`)
- Hacker News: `hn:{objectID}` (e.g., `hn:39482011`)
- Web: `web:{sha1(url).slice(0,12)}`
- X (added by Claude via WebFetch): `x:{sha1(url_or_tweet_id).slice(0,12)}`

Use these IDs when checking whether an opportunity already exists or when referencing evidence back to history.

## Scoring (1-5)

The weighted score in every validated opportunity file is computed from `profile.yml.scoring_weights`, which must sum to 1.0. Dimensions:

| Dimension | What it measures |
|---|---|
| `pain_intensity` | How acute and frequent the pain is for the specific persona. 5 = weekly, explicit "I'd pay". 1 = nice-to-have / mild annoyance. |
| `market_size` | Bottom-up reachable market × plausible price. 5 = >$10M/y addressable from public communities. 1 = <$100k/y ceiling. |
| `willingness_to_pay` | Evidence of current spend or explicit dollar amounts. 5 = multiple people naming a price. 1 = no pricing signal. |
| `unfair_advantage_fit` | How well the user's `unfair_advantages` apply. 5 = one of them is load-bearing for the solution. 1 = none apply. |
| `time_to_mvp` | Whether an MVP fits in 2 weeks with 1-2 features. 5 = 1 weekend prototype. 1 = 3+ months. |

`Score = round((Σ weight_i × dim_i) × 10) / 10`, expressed as `X.X/5`.

## Verdict rules

- **Pursue** if `Score ≥ 4.0` AND at least one unfair advantage applies AND no deal-breakers matched.
- **Park** if `3.0 ≤ Score < 4.0` OR the idea is strong but the user is capacity-constrained.
- **Kill** if `Score < 3.0` OR a deal-breaker is unavoidable OR no unfair advantage applies.

The verdict line goes at the top of the opportunity file:
```
**Verdict:** Pursue | Park | Kill — {one-sentence reason}
```

## What to always do

1. Before creating a new opportunity file, check `opportunities/` for an existing file referencing the same source URL. If one exists, **update** it rather than creating a duplicate.
2. Every edit to an opportunity file appends an entry to its `## Validation log`:
   `- {YYYY-MM-DD} — {what changed in one line}`
3. Never put user-specific opinions (framing, preferred domains, scoring interpretations) into this file or any other system mode. Those go in `modes/_profile.md`.
4. When quoting sources, preserve the original URL and author credit. Short excerpts only — do not dump entire threads into opportunity files.

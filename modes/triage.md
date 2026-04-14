# Mode: triage

Convert raw feed items into opportunity candidates, filtered by profile fit.

## Inputs

- `data/feed.md` — pre-filtered items from scanners
- `config/profile.yml` — `interests`, `deal_breakers`, `want_to_work_on`, `unfair_advantages`
- `modes/_profile.md` — user-specific framing and learned preferences
- `opportunities/` — existing opportunity folders (for dedup)
- `config/opportunity.template.md` — skeleton for new opportunity files

## Data model

**Every opportunity is a folder**, not a single file:

```
opportunities/{###}-{slug}-{YYYY-MM-DD}/
├── opportunity.md      # the main validation file (required)
├── research.md         # deep research output (optional, written by `deep` mode)
└── evidence/           # optional folder for cached quotes, screenshots, exports
```

When dedupping or iterating over existing opportunities, look for `opportunities/*/opportunity.md` — NOT `opportunities/*.md`. A folder without `opportunity.md` is considered incomplete and should be flagged (not silently skipped).

## Step 1 — Load context

Read `config/profile.yml`, `modes/_profile.md`, and scan every `opportunities/*/opportunity.md` for already-referenced source URLs (look in the Evidence log and the `Source:` header). Build a `seenUrls` set.

## Step 2 — Read feed.md

Parse every `### {title}` entry since the user's last triage (or all entries if this is the first run). Extract the `id`, `url`, `sub`/`author`, `matched` signals, and the blockquote body.

Skip items whose `url` is already in `seenUrls`.

### Jobs-source items (special handling)

Items with `matched: ["job-signal"]` come from `scan-jobs.mjs`. They are NOT pain posts — each one is a single role at a company. Treat them as **market signals**, not candidates:

1. Group jobs-tagged items by role archetype. Normalize titles: "Senior AI Evaluation Engineer" + "Staff Eval Engineer" + "ML Evaluation Scientist" all collapse to `eval-engineer`. Use judgment — if in doubt, err on coarser clustering.
2. For each cluster with ≥3 companies hiring, emit ONE synthetic candidate into the triage output representing the market gap the cluster points to. For example:
   ```
   Cluster: eval-engineer (6 companies: Anthropic, LangChain, Braintrust, Arize, W&B, Letta)
   → Market signal: "Agent evaluation tooling has strong hiring pull. Worth deep-research on what specifically these teams are trying to solve."
   ```
3. Clusters with <3 companies are too weak — drop them from triage output but leave them in `feed.md` for later re-triage.
4. Do NOT create opportunity stubs directly from clusters. Instead, for each strong cluster, recommend: `/opportunity-finder deep "{cluster-shaped problem statement}"`. The user can then pick which cluster to research deeply before validation.

## Step 3 — Score each candidate

For each remaining item, produce a 1-5 raw score on four dimensions:

| Dimension | 1 | 5 |
|---|---|---|
| **Pain clarity** | vague complaint, no persona | specific persona, frequency, and cost |
| **Novelty** | feature of an existing product | no comparable tool exists publicly |
| **Profile fit** | outside user domains, no advantage applies | inside domains AND an unfair advantage applies |
| **Evidence strength** | single anecdotal post | multiple independent quotes, or explicit $ willingness-to-pay |

Raw composite = arithmetic mean of the four dimensions.

### Step 3b — Apply source + influencer weights

The raw score is then multiplied by two weights read from `sources.yml`:

1. **Source weight**: look up the item's source entry in `sources.yml` (the sub name for reddit items, the query name for HN, the URL for web/newspapers, the handle for X/LinkedIn, the company for jobs). Use the `weight` field on that entry. Default 1.0 if missing.

2. **Influencer weight**: if the item's author matches any handle under `influencers.people[].handles.*` (e.g., `@swyx` matches the X handle of "Shawn Wang"), use that person's `weight`. Default 1.0 if no match. Only apply the single highest-weighted match per item — do not stack.

Final score:

```
final = min(5.0, raw_composite × source_weight × influencer_weight)
```

Examples:

- Raw 3.5 on a post in `r/LocalLLaMA` (weight 1.5) → `3.5 × 1.5 = 5.25 → capped to 5.0`
- Raw 3.0 on a post in `r/smallbusiness` (weight 0.7) → `3.0 × 0.7 = 2.1` → dropped
- Raw 3.8 from `@swyx` (influencer weight 1.5) on X search with source weight 1.2 → `3.8 × 1.2 × 1.5 = 6.84 → capped to 5.0`

When showing the candidates table, include both the raw composite and the final weighted score:

```
| # | Source       | Snippet                       | Raw | ×Src | ×Inf | Final | Why |
```

Drop anything:

- final score below **3.0**, OR
- matching any `deal_breakers` from `profile.yml`, OR
- already present in `opportunities/`.

### Scoring-inflation guard (run after weights are applied)

Source weights frequently push heterogeneous candidates to the 5.0 cap, which
makes the Final column uninformative. Before producing the candidate list,
check the **surviving** candidates (the ones above the 3.0 threshold):

1. Let `S` = count of surviving candidates.
2. Let `H` = count of surviving candidates with `Final ≥ 4.5`.
3. If `S ≥ 4` AND `H / S ≥ 0.50`, **saturation is detected**.

When saturation is detected, you must **re-rank the surviving candidates by
the Pain clarity dimension alone** (the first dimension from `_shared.md`
§Scoring — the 1-5 raw value, not the weighted final). Tie-break with raw
composite, then with source weight. Present the re-ranked list to the user
and add a one-line note to the candidate table explaining the re-rank, e.g.:

> Note: source-weight inflation pushed 7 of 9 candidates ≥4.5. Re-ranked by
> Pain clarity dimension alone; final scores shown for reference only.

The Final column is still shown but is no longer the ordering key.

## Step 4 — Present candidates to the user

First show a compact table as the top-level overview (use the actual items,
not placeholders):

```
| # | Source       | Snippet                                    | Raw | ×Src | ×Inf | Final | Pain | Domain           |
|---|--------------|--------------------------------------------|-----|------|------|-------|------|------------------|
| 1 | r/SaaS       | "I hate billing reconciliation…"           | 3.5 | 1.2  | 1.0  | 4.2   | 5    | B2B finance ops  |
| 2 | hn:39482011  | "Why is there no Mint for SaaS revenue?"   | 4.1 | 1.0  | 1.0  | 4.1   | 4    | B2B finance ops  |
```

If the inflation guard fired, order the rows by the Pain column (desc) and
include the re-rank note above the table.

**Then, under the table, produce a per-candidate detail block for every row
the user is being asked to decide on.** The verbatim blockquote is mandatory
— never paraphrase, never summarize. Use this format exactly:

```
### #N — {sub or source} — {author} — Raw {raw} · Final {final}
> {verbatim blockquote from data/feed.md, ≤500 chars, preserved exactly, no paraphrasing; truncate with … if longer}

Why it scored: {1-line rationale citing pain-clarity + unfair-advantage fit}
URL: {feed item url}
```

To extract the verbatim quote for a given feed id, use the helper utility:

```
node scripts/validate-triage-quotes.mjs data/feed.md <id_1> <id_2> ...
```

It prints `{id}\t{blockquote}` for each id, with internal newlines encoded
as `\n` and quotes truncated at 500 chars. Exit code 0 if every id resolved.
You run this yourself via Bash — never ask the user to.

Show 8–12 candidates with full quotes. If more pass the threshold, surface
the top 12 and report the remaining count.

After the detail blocks, ask:

> "Promote which of these to opportunity files? (`all` for ≥4.0, `1,3` for specific, `none` to skip)"

Default to **all ≥ 4.0** if the user just says "yes" or "go". When the
inflation guard has fired, default instead to **the top 5 by Pain clarity**.

## Step 5 — Create opportunity stubs

For each chosen candidate:

1. Compute `{###}` = (max existing 3-digit number across `opportunities/*/` folder names) + 1. Ignore the root `.gitkeep`.
2. Compute `{slug}` from the title: lowercase, strip punctuation, dash-separated, ≤40 chars.
3. Create the folder `opportunities/{###}-{slug}-{YYYY-MM-DD}/` (use Bash `mkdir -p`).
4. Copy `config/opportunity.template.md` to `opportunities/{###}-{slug}-{YYYY-MM-DD}/opportunity.md`.
5. Fill the copied `opportunity.md`:
   - Title, Domain (pick from `config/profile.yml`'s `interests.domains` that best fits), Created, Source.
   - Pre-populate section **6. Evidence log** with the feed item URL + quote + date:
     ```
     | {YYYY-MM-DD} | {source} | "{short quote}" — <{url}> | seed item from triage |
     ```
   - Leave sections 1-5 as the template's placeholder bullets (validate mode will fill them).
   - Add `- {YYYY-MM-DD} — stub created from triage` to `## Validation log`.
6. Copy `config/opportunity-README.template.md` to `opportunities/{###}-{slug}-{YYYY-MM-DD}/README.md` and substitute the `{placeholder}` tokens:
   - `{number}` ← the 3-digit `{###}` from step 1
   - `{title}` ← the candidate title from `feed.md`
   - `{slug}` ← the slug from step 2
   - `{date}` ← today's date (`YYYY-MM-DD`)
   - `{domain}` ← the domain you picked in step 5
   - `{owner}` ← `config/profile.yml`'s `founder.name` (and email if present)
   - `{source_url}` ← the feed item URL
   - `{seed_quote}` ← the verbatim blockquote from `feed.md` for this item (use `scripts/validate-triage-quotes.mjs` if you don't already have it cached from Step 4)
   Do all the substitutions yourself with the Edit tool — never leave `{placeholder}` tokens in the written README.

## Step 6 — Suggest next step

```
Created {N} opportunity folder(s): 003, 004, 005
→ If the problem is unfamiliar: `/opportunity-finder deep 003` first (maps the territory, no solutions — writes to opportunities/003-.../research.md).
→ If you already know the problem cold: `/opportunity-finder validate 003` straight to devil's-advocate flow.
```

For market-signal clusters from jobs-source items (Step 2), recommend `deep` only — no stubs were created:

```
Market signals detected (jobs clusters):
  • eval-engineer — 6 companies hiring → /opportunity-finder deep "agent evaluation tooling market gap"
  • inference-infra-engineer — 4 companies hiring → /opportunity-finder deep "LLM inference infrastructure pain"
```

## Rules

- Never edit `feed.md` from triage. Read-only.
- Never invent quotes. Every Evidence log entry must come from an actual feed item.
- Promote only what the user approves (or the ≥4.0 default). Do not auto-promote lower-scored items to "save effort later".
- If the feed is empty or all items are already in `opportunities/`, tell the user plainly and suggest `/opportunity-finder scan`.

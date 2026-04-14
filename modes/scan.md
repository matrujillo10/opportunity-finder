# Mode: scan

Run all scrapers, then process the X queue interactively.

## Step 1 — Run the scrapers

Run these sequentially via the Bash tool (the user never types these; you run them on their behalf). Surface the summary line each one prints.

```bash
node scripts/scan-reddit.mjs
node scripts/scan-hn.mjs
node scripts/scan-web.mjs
node scripts/scan-jobs.mjs
node scripts/build-x-queue.mjs
node scripts/build-linkedin-queue.mjs
```

Report the totals (admitted / skipped / errors) to the user after each script. If any scanner fails with a network or config error, stop and surface the error — do not hide it.

Note: the `web` scanner reads both `config/sources.yml` `web.urls` AND `newspapers.urls` — both hit the same plain-HTTP extraction path. If `newspapers` pages return <500 chars after strip-tags, they're silently dropped as low-signal.

## Step 2 — Process the X queue

Scripts never fetch X. That is Claude's job.

1. Read `data/x-queue.md`.
2. Read `keywords.yml` and compile the `signals` list (same regexes used by the scanners).
3. For each unchecked `- [ ]` line in the queue (handles and searches), in order:
   - Call **WebFetch** on the URL.
   - Scan the returned text for posts/threads/tweets that match any `signals` regex and do NOT match any `noise` regex.
   - For each match, append an entry to `data/feed.md` under a section `## {today} x` (create the section if missing), using exactly the format `scan-reddit.mjs` produces:
     ```
     ### {title or first 80 chars of the tweet}
     - **id:** x:{sha1(permalink).slice(0,12)}
     - **url:** {permalink}
     - **author:** {handle}
     - **fetched:** {ISO timestamp}
     - **matched:** {JSON array of signal names that matched}

     > {quote excerpt, ≤800 chars}
     ```
   - Also append a row to `data/scan-history.tsv` with status `added`:
     ```
     {id}\t{today}\tx\t{url}\t{title_or_excerpt}\tadded
     ```
   - If the X page cannot be read (rate limit, blocked, login wall), note the URL, leave the checkbox unchecked, and move on.
4. Mark each processed queue line `- [x] (added {orig_date}, processed {today})`.
5. Save `data/x-queue.md`.

## Step 3 — Process the LinkedIn queue

Scripts never fetch LinkedIn either. Same protocol as X, with an important twist: **LinkedIn blocks aggressively**. Many URLs will return a login wall, an empty HTML shell, or a 999 response. Handle that explicitly — mark blocked items and move on so the rest of the queue still runs.

1. Read `data/linkedin-queue.md`.
2. For each unchecked `- [ ]` line in the queue (profiles, companies, searches), in order:
   - Call **WebFetch** on the URL.
   - If the response is a login wall, contains only JavaScript placeholders, returns <300 chars of real text, or the HTTP status is ≥400 (including 999): treat as **blocked**. Mark the queue line `- [!] (added {orig_date}, blocked {today})` and move on. Do not append anything to feed.md.
   - If the response has usable text: scan for posts/updates matching `signals` (and not `noise`) from `keywords.yml`, same as X. For each match, append a feed entry under `## {today} linkedin`:
     ```
     ### {first 80 chars of the post}
     - **id:** linkedin:{sha1(permalink).slice(0,12)}
     - **url:** {permalink}
     - **author:** {profile name}
     - **fetched:** {ISO timestamp}
     - **matched:** {JSON array of signal names}

     > {quote excerpt, ≤800 chars}
     ```
   - Also append a `linkedin` row to `data/scan-history.tsv`.
3. Mark successful items `- [x] (added {orig_date}, processed {today})` and blocked items `- [!] (added {orig_date}, blocked {today})`.
4. Save `data/linkedin-queue.md`.

Expect 30-80% of LinkedIn items to come back blocked. That's LinkedIn's anti-scraping posture, not a bug in the system. `build-linkedin-queue.mjs` retries blocked items after 3 days in case behavior changes.

## Step 4 — Summarize

Print a compact summary:

```
Scan complete — {date}
  reddit:   +{n} admitted
  hn:       +{n} admitted
  web:      +{n} admitted (blogs + newspapers)
  jobs:     +{n} admitted ({m} companies)
  x:        +{n} admitted (from {q} queue items)
  linkedin: +{n} admitted, {b} blocked (from {q} queue items)

→ Run `/opportunity-finder triage` to convert new feed items into opportunity candidates.
```

## Rules

- Never edit `config/sources.yml` or `config/keywords.yml` from this mode unless the user explicitly asks to add/remove sources. They are user-layer.
- Respect `noise` regexes even when processing X and LinkedIn — do not admit crypto/giveaway/hiring content through the WebFetch path either.
- Do not dump full thread bodies into `feed.md`. 800-char quote cap per item.
- If the user asks to add a new X handle, LinkedIn profile, or newspaper, edit `config/sources.yml` (user layer) and re-run the relevant script.
- Jobs items (from `scripts/scan-jobs.mjs`) bypass the keyword prefilter by design — don't re-filter them here.

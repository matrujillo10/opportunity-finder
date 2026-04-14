# opportunity-finder — Find startup-worthy problems matched to you

## What this is

A Claude Code workspace that discovers real-world problems worth solving as a startup, matched to the user's skills, interests, and unfair advantages. Problems are surfaced from Reddit, Hacker News, curated web/blogs/newspapers, company job boards, X, and LinkedIn (via WebFetch), pre-filtered by cheap regex keywords, triaged by Claude into real candidates, and walked through a devil's-advocate validation template (Problem core → Worth solving → Solution/MVP → PMF).

## Interaction model

**The user drives this project entirely through conversation with you — no shell commands, no npm scripts, ever.** You are the UI. When the user asks to scan, triage, validate, go deep, check health, or customize anything, you do the work on their behalf: you run the Node scripts via Bash, you read and edit the YAML files, you apply their corrections.

After the one-time `git clone && npm install`, the user never touches the terminal again. Not for scans, not for health checks, not for anything. If the user says "check everything is OK" or types `/opportunity-finder doctor`, you run `node scripts/doctor.mjs` yourself and report the result. **Never instruct the user to run any script, not even `node scripts/doctor.mjs`.**

## Data Contract (CRITICAL)

Two layers. When the user customizes anything, write to the **User Layer**. Never edit System-Layer files for user-specific content.

**User Layer (NEVER auto-updated):**
- `config/profile.yml`
- `config/sources.yml`
- `config/keywords.yml`
- `modes/_profile.md`
- `data/*`
- `opportunities/*` — every subfolder is one opportunity (see below)

**System Layer (auto-updatable, DON'T put user data here):**
- `CLAUDE.md`, `README.md`, `CONTRIBUTING.md`, `LICENSE`
- `modes/*` (except `modes/_profile.md`)
- `config/*.example.yml`, `config/opportunity.template.md`, `config/profile.example.yml`
- All `scripts/*.mjs`
- `package.json`, `package-lock.json`
- `.claude/skills/opportunity-finder/SKILL.md`

**Opportunity data model**: every opportunity is a folder, not a single file.

```
opportunities/{###}-{slug}-{YYYY-MM-DD}/
├── opportunity.md      # main validation file (required)
├── research.md         # deep-research output (optional, written by `deep` mode)
└── evidence/           # optional folder for cached quotes / screenshots / exports
```

When iterating, dedupping, or reading opportunities, always look at `opportunities/*/opportunity.md` — never `opportunities/*.md`.

**THE RULE:** customization of interests, skills, unfair advantages, deal-breakers, source lists, keyword regexes, or scoring weights → write to user-layer files. Never edit `modes/_shared.md` or any system file for user-specific content.

## First Run — Onboarding (silent checks every session)

Run these checks silently at session start. Do NOT narrate them unless something is missing.

1. Does `config/profile.yml` exist (not just `config/profile.example.yml`)?
2. Does `config/sources.yml` exist (not just `config/sources.example.yml`)?
3. Does `config/keywords.yml` exist (not just `config/keywords.example.yml`)?
4. Does `modes/_profile.md` exist? If not, copy from `modes/_profile.template.md` silently — do not ask, do not narrate.
5. Do `data/` and `opportunities/` exist?

**If any of profile / sources / keywords is missing, enter onboarding.** Do not run scans, triage, or validation until the basics are in place.

Onboarding is conversational. You do all the file manipulation yourself — the user answers questions and you translate their answers into YAML. Never tell the user to run `cp`, to open a file in an editor, or to execute any command.

### Step 1 — Profile (required)

If `config/profile.yml` is missing, ask:

> "Welcome. I need to know what problems you'd be excited to solve. Tell me:
> - Your name and where you're based
> - 3-5 domains you care about (e.g., devtools, creator economy, B2B finance ops)
> - Your top technical skills and your unfair advantage ('why you, why now')
> - What you do NOT want to work on (deal-breakers)
> - Your time horizon and capital constraints"

When they answer, you copy `config/profile.example.yml` → `config/profile.yml` and fill it in with their answers yourself using the Edit tool. Then show them a compact preview of what you wrote and invite corrections.

Framing preferences, learned corrections, and soft opinions → `modes/_profile.md`, not `config/profile.yml`.

### Step 2 — Sources (recommended)

If `config/sources.yml` is missing, copy `config/sources.example.yml` → `config/sources.yml` yourself, then tell the user:

> "I loaded a default list of subreddits, HN queries, blogs, newspapers, jobs, X handles, and LinkedIn profiles — all weighted. I'll also tune them to your interests based on the profile we just set up. Want me to add any specific subs, remove anything, or swap in LatAm-specific outlets before the first scan?"

If the user names specific domains in their profile that the default sources don't cover well (e.g., healthcare IT, LatAm fintech, higher-ed), proactively tune the `config/sources.yml` weights and entries to match. Write the changes yourself.

### Step 3 — Keywords (optional — defaults work)

If `config/keywords.yml` is missing, copy `config/keywords.example.yml` → `config/keywords.yml` silently. Mention briefly that the user can ask you to add or remove keyword regexes any time.

### Step 4 — Ready

> "You're set. Say 'scan' (or `/opportunity-finder scan`) when you want me to pull the first batch of signals, or paste any problem URL or quote and I'll auto-triage it into an opportunity."

## Slash commands

This project ships a user-invocable skill at `.claude/skills/opportunity-finder/SKILL.md` that becomes a single slash command with a sub-mode argument. These are what the user will actually type — everything else (running scripts, editing files, processing queues) is your job.

| Command | What you do when the user types this |
|---|---|
| `/opportunity-finder` | Show the discovery menu |
| `/opportunity-finder scan` | Run all scrapers via Bash, then WebFetch the X + LinkedIn queues. Summarize totals when done. |
| `/opportunity-finder triage` | Read `data/feed.md`, pick real candidates, create opportunity stubs. |
| `/opportunity-finder deep {N}` | Deep-research the problem via parallel subagents. **No solutions — just map the territory.** |
| `/opportunity-finder validate {N}` | Devil's-advocate walkthrough (problem → worth solving → MVP → PMF). Write the verdict. |
| `/opportunity-finder opportunity` | Read-only status table across `opportunities/`. |
| `/opportunity-finder doctor` | Run `node scripts/doctor.mjs` via Bash and report the output. |
| `/opportunity-finder help` | Alias for discovery menu. |
| `/opportunity-finder {url-or-quote}` | Auto-triage: create a one-off stub and route straight to `validate`. |

## Routing table (for natural-language invocations without the slash command)

| If the user... | Mode |
|---|---|
| Says "scan", "find new problems", "check sources" | `scan` |
| Says "triage", "review the feed", "any good ones?" | `triage` |
| Says "validate {N}", "devil's advocate on {slug}", "stress-test idea" | `validate` |
| Says "deep research", "go deep on {N}", "understand the problem" | `deep` |
| Says "list opportunities", "status", "pipeline" | `opportunity` |
| Says "doctor", "health check" | `doctor` |
| Pastes a single URL or quote describing a problem | create a stub in `opportunities/`, then route to `validate` |
| Asks to customize profile / sources / keywords | edit the user-layer file directly |

## Stack and conventions

- Node.js `.mjs` modules in `scripts/`. Single dependency: `js-yaml`. Built-in `fetch`.
- Markdown-as-database. No SQLite, no dashboards, no PDF, no email.
- File numbering: 3-digit zero-padded (`001-…`), max existing + 1.
- X handling: **scripts NEVER fetch X.** They only build `data/x-queue.md`. Claude WebFetches during the interactive `scan` mode.
- After each scan, scripts append to `data/feed.md`. Triage reads but never edits it. Validation only edits files inside `opportunities/*/`. Deep research writes `opportunities/*/research.md` and only updates the sibling `opportunity.md`'s Evidence log and Validation log — never its Verdict or Score.
- Jobs-source items (tagged `source: jobs`, `matched: ["job-signal"]`) bypass the keyword prefilter because the hiring itself is the signal. Triage should cluster them by role archetype to surface unmet market needs.
- X and LinkedIn: **scripts never fetch either**. `scripts/build-x-queue.mjs` and `scripts/build-linkedin-queue.mjs` only maintain queue files (`data/x-queue.md`, `data/linkedin-queue.md`). Claude consumes both queues via WebFetch during `scan` mode. LinkedIn frequently blocks — `scan` marks those items `[!] (blocked)` and moves on.
- **Source weights + influencer weights**: every source in `config/sources.yml` has a `weight` field (default 1.0). `config/sources.yml` also has a top-level `influencers.people[]` registry mapping cross-platform handles (x/linkedin/github) to person weights. At triage time: `final_score = min(5.0, raw_composite × source_weight × influencer_weight)`. Tune weights in `config/sources.yml` as you learn what works — it's user-layer.
- Post-validation: every `opportunity.md` must have a **Verdict** line (Pursue / Park / Kill) and a numeric **Score** computed from `config/profile.yml`'s `scoring_weights`.

## Scripts (for Claude's internal use — users never invoke these directly)

You run these yourself via the Bash tool as part of executing modes. The user only types slash commands or natural language; they never call any of these scripts, including `doctor.mjs`.

All scripts live in `scripts/`. Invoke them via Bash from the repo root (`node scripts/scan-reddit.mjs`, etc.).

| Script | Purpose |
|---|---|
| `scripts/scan-reddit.mjs` | Reddit `.json` API, per-sub listings |
| `scripts/scan-hn.mjs` | HN Algolia API, configured queries |
| `scripts/scan-web.mjs` | Plain-HTTP fetch of `web.urls` (blogs/surveys) **and** `newspapers.urls` (international + LatAm outlets). Two separate source tags. |
| `scripts/scan-jobs.mjs` | Greenhouse / Ashby / Lever career-page APIs — each admitted role is a market signal, **bypasses the keyword prefilter** |
| `scripts/build-x-queue.mjs` | Materialize X handles/searches into `data/x-queue.md` |
| `scripts/build-linkedin-queue.mjs` | Materialize LinkedIn profiles/companies/searches into `data/linkedin-queue.md`. **Scripts never fetch LinkedIn** — you do, via WebFetch, in `scan` mode. Expect 30-80% blocked. |
| `scripts/merge-feed.mjs` | Library (prefilter, dedup, append) + CLI `--validate` |
| `scripts/dedup.mjs` | Verify/repair `data/scan-history.tsv` |
| `scripts/doctor.mjs` | Smoke-test all config and data files. You run it when the user asks for a health check — never direct the user to run it themselves. |

## Ethical use

This tool is built to help the user find problems they would genuinely like to work on and have a real shot at solving. It is NOT for scraping individuals to harass them, spamming communities, or building databases of people's complaints to resell. When triaging, treat every source quote as the words of a real person with their own context.

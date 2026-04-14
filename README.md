# opportunity-finder

Find real-world problems worth solving as a startup, matched to your skills, interests, and unfair advantages.

A Claude Code workspace that pulls signal from Reddit, Hacker News, curated blogs, newspapers (international + LatAm), company job boards, X, and LinkedIn — filters through keyword regexes plus weighted source / influencer ranking — and then walks you through either **deep problem research** (parallel subagents, no solutions) or a **devil's-advocate validation template** (problem → worth solving → MVP → PMF) for each promising idea.

Everything is markdown-as-database. No dashboard, no SQLite, no PDF. You drive it entirely through conversation with Claude Code — no shell commands, no npm scripts, no plumbing. Once installed, you never touch the terminal again.

---

## Install (one-time setup)

```bash
git clone https://github.com/matrujillo10/opportunity-finder.git
cd opportunity-finder
npm install
```

Then open the directory in [Claude Code](https://claude.com/claude-code) and say **"hi"** (or anything). That's the last time you touch the terminal.

On your first message Claude reads `CLAUDE.md`, notices your user-layer files don't exist yet, and walks you through a short conversational onboarding: it asks for your name, domains of interest, unfair advantages, and deal-breakers, then creates `config/profile.yml`, `config/sources.yml`, `config/keywords.yml`, and `modes/_profile.md` for you. No files to copy, no YAML to hand-edit unless you want to.

---

## Using it — just talk to Claude

Inside Claude Code, in this directory. Everything is either a slash command or natural language.

| Say this | What happens |
|---|---|
| `/opportunity-finder scan` — or "scan for new problems" | Claude runs all the scrapers for you and processes the X + LinkedIn queues via WebFetch, then summarizes what was found |
| `/opportunity-finder triage` — or "any good ones?" | Claude reads `data/feed.md`, applies source + influencer weights, filters by your deal-breakers, and proposes opportunity candidates for you to approve |
| `/opportunity-finder deep 3` — or "go deep on opportunity 3" | Claude dispatches 4-5 parallel research subagents to understand the problem, stakeholders, and existing landscape. Writes `opportunities/003-…/research.md`. **No solutions — just mapping the territory.** |
| `/opportunity-finder validate 3` — or "devil's advocate on 3" | Claude walks `opportunities/003-…/opportunity.md` through the validation template (Problem core → Worth solving → MVP → PMF signals) in harsh-but-fair investor mode, then writes a Pursue / Park / Kill verdict |
| `/opportunity-finder opportunity` — or "show me the pipeline" | Read-only status table across every `opportunities/*/opportunity.md` |
| `/opportunity-finder doctor` — or "is everything OK?" | Claude runs a 10-check smoke test and reports the result |
| Paste a Reddit / HN / X / blog URL, or a problem quote | Auto-triage: Claude creates an opportunity folder from it and routes straight to `validate` |
| "Add `r/datascience` to my sources" | Claude edits `config/sources.yml` for you |
| "Stop surfacing consumer social ideas" | Claude adds to your `deal_breakers` in `config/profile.yml` |
| "The scoring felt too harsh on idea 4" | Claude records the correction in `modes/_profile.md` so next time is better |

The loop is: **scan → triage → [deep] → validate → opportunity**. You can skip `deep` if you already know the domain cold.

---

## Architecture

- **Markdown as database.** `data/feed.md` is append-only. `data/scan-history.tsv` is the dedup ledger. Each validated idea gets its own folder under `opportunities/{###}-{slug}-{date}/` containing `opportunity.md` plus any `research.md` or `evidence/` artifacts. No binary blobs, no SQLite.
- **Scripts do the cheap work.** Under the hood, Claude runs a small set of Node.js scripts that hit public APIs directly (Reddit `.json`, HN Algolia, Greenhouse/Ashby/Lever, plain HTTP for blogs and newspapers) and pre-filter with keyword regexes before anything reaches an LLM. Zero tokens spent on scraping. You never invoke these yourself.
- **Claude does the smart work.** Triage, deep research, and validation read the filtered feed and walk you through structured workflows defined in `modes/*.md`. Each mode is a single markdown file with explicit steps and rules.
- **X and LinkedIn are special.** Public APIs aren't available, scraping is blocked, and login is required for most content. The solution: scanners maintain queues (`data/x-queue.md`, `data/linkedin-queue.md`) that Claude consumes via its own WebFetch during the interactive `scan` mode. LinkedIn blocks aggressively; blocked items are marked `[!]` and retried after 3 days.
- **Weights, not hardcoding.** Every source in `config/sources.yml` has a `weight` (default 1.0). `config/sources.yml` also has a top-level `influencers.people[]` registry with per-person weights. Triage computes `final_score = min(5.0, raw × source_weight × influencer_weight)` and drops anything below 3.0. Ask Claude to retune weights as you learn what works.

---

## User / system layer

This project has a strict two-layer design. It's load-bearing — respect it and updates stay painless; violate it and you'll clobber personalization on every sync.

**User layer** (never auto-updated, gitignored, personal):
- `config/profile.yml` — you, your skills, unfair advantages, deal-breakers
- `config/sources.yml` — subs, queries, URLs, handles, weights, influencer registry
- `config/keywords.yml` — pre-filter regexes
- `modes/_profile.md` — framing preferences, learned corrections
- `data/*` — scraped feed, dedup ledger, WebFetch queues
- `opportunities/*/` — your validated ideas. Each is a folder: `opportunity.md` (required), `research.md` (optional, written by deep mode), `evidence/` (optional)

**System layer** (shipped by the project, can be safely replaced on upgrade):
- `CLAUDE.md`, `README.md`, `CONTRIBUTING.md`, `LICENSE`
- `package.json`, `package-lock.json`
- All `scripts/*.mjs` (scanners, library, doctor)
- `modes/*` (except `_profile.md`; `_profile.template.md` is the seed)
- `config/*.example.yml`, `config/opportunity.template.md`
- `.claude/skills/opportunity-finder/SKILL.md`

**Rule of thumb:** customization = user layer. Fix or feature = system layer. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full contract.

---

## What Claude runs under the hood

You don't need to know any of this to use the project — it's here for transparency and for contributors. Every script below lives in `scripts/` and is invoked by Claude when you run a slash command. You never invoke them yourself.

| Script | Purpose |
|---|---|
| `scripts/scan-reddit.mjs` | Reddit `.json` API per sub × listing |
| `scripts/scan-hn.mjs` | HN Algolia search |
| `scripts/scan-web.mjs` | Plain-HTTP fetch of `web.urls` + `newspapers.urls`, separate source tags |
| `scripts/scan-jobs.mjs` | Greenhouse / Ashby / Lever career-page APIs — admits roles as market signal, bypasses keyword prefilter |
| `scripts/build-x-queue.mjs` | Materialize X handles / searches → `data/x-queue.md` (Claude WebFetches later) |
| `scripts/build-linkedin-queue.mjs` | Materialize LinkedIn profiles / companies / searches → `data/linkedin-queue.md` (expects blocks) |
| `scripts/merge-feed.mjs` | Shared library: load keywords, prefilter, dedup, append |
| `scripts/dedup.mjs` | Verify / repair `data/scan-history.tsv` |
| `scripts/doctor.mjs` | Smoke-test all config + data files (10 checks) |

| Mode | File | Invoked by |
|---|---|---|
| `scan` | `modes/scan.md` | `/opportunity-finder scan` |
| `triage` | `modes/triage.md` | `/opportunity-finder triage` |
| `deep` | `modes/deep.md` | `/opportunity-finder deep {N}` |
| `validate` | `modes/validate.md` | `/opportunity-finder validate {N}` |
| `opportunity` | `modes/opportunity.md` | `/opportunity-finder opportunity` |

---

## Project status

**v1.** Manual invocation only (you or your scheduler — no background daemons in this repo). No dashboard, no PDF, no SQLite, no multi-user. Focused on the core loop: **scan → triage → [deep] → validate → opportunity**.

Tested on macOS / Linux with Node.js 20+. Should work on Windows but untested.

---

## Contributing

PRs welcome. **Before opening one, read [CONTRIBUTING.md](./CONTRIBUTING.md)** — especially the section on what goes in the user layer vs. the system layer. TL;DR: personal data and source choices stay in your local user-layer files; architectural changes and new features go in the system layer and can be contributed back.

Contributors running or debugging the scripts directly can do so via `node scripts/scan-reddit.mjs` etc. (see CONTRIBUTING.md). End users never need to.

## License

MIT. See [LICENSE](./LICENSE).

## Credits

Architectural pattern (markdown-as-database, modes/, two-layer user/system separation, skill-as-router) inspired by [career-ops](https://github.com/santifer/career-ops) by santifer. This project retargets the same pattern from "find and evaluate jobs" to "find and validate startup-worthy problems".

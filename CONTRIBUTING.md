# Contributing to opportunity-finder

Thanks for your interest. This project is built to be forked and personalized — most users will customize it heavily without ever contributing upstream, and that's expected. If you *do* want to contribute something back, this guide explains how to do it without breaking anyone else's customizations.

## The data contract (read this first)

Every file in the repo belongs to one of two layers:

### System layer (auto-updatable, upstream-owned)

These files are shipped by the project and can be updated safely by a future sync. Contributions should go here.

- `CLAUDE.md`, `README.md`, `CONTRIBUTING.md`, `LICENSE`
- `package.json`, `package-lock.json`
- All `scripts/*.mjs` files (scanners, library, doctor, queue builders)
- `modes/_shared.md`, `modes/scan.md`, `modes/triage.md`, `modes/validate.md`, `modes/opportunity.md`, `modes/deep.md`
- `modes/_profile.template.md` — the seed for the user customization file
- `config/profile.example.yml`, `config/sources.example.yml`, `config/keywords.example.yml`, `config/opportunity.template.md`
- `.claude/skills/opportunity-finder/SKILL.md`

### User layer (personal, never auto-updated)

These files hold the user's identity, sources, and scraped content. They are `.gitignore`'d. **Never put user-specific content into system-layer files.** If you want a behavior configurable, add a field to the system-layer template and read it from the user-layer file at runtime.

- `config/profile.yml`
- `config/sources.yml`
- `config/keywords.yml`
- `modes/_profile.md`
- `data/*`
- `opportunities/*/` (every subfolder is one opportunity: `opportunity.md` + optional `research.md` + optional `evidence/`)

**The rule:** if a change is user-specific (your interests, your subreddits, your unfair advantages), it goes in the user layer. If it's a bug fix, a new mode, a new scanner, or an architectural improvement, it goes in the system layer.

## What to contribute

Good contributions:

- **New scanners** for sources the project doesn't cover yet (RSS, Substack, Mastodon, etc.). Follow the shape of `scripts/scan-reddit.mjs` and `scripts/scan-hn.mjs`.
- **New modes** in `modes/`. Follow the structure of existing modes — clear inputs, steps, output format, rules section at the bottom.
- **Better defaults** in `config/sources.example.yml` and `config/keywords.example.yml`, as long as they stay broadly useful (not tuned to one person's niche).
- **Bug fixes** in any script, especially around dedup, parsing, or queue handling.
- **Doctor checks** that catch realistic broken states.
- **Documentation** — especially edge cases and "what do I do when X" recipes.

Contributions we'll likely decline:

- Hard-coding your personal domains, subreddits, or unfair advantages into any system file. Those go in your local user-layer files.
- New dependencies beyond `js-yaml` without a strong reason. This project deliberately stays small.
- UI / dashboard / database layers. Markdown-as-database is the whole point.
- Playwright or other browser automation for scraping. The X/LinkedIn queue pattern handles JS-heavy sources via Claude's `WebFetch`.

## Development workflow

1. **Fork the repo and clone your fork.**
2. `npm install` — only dependency is `js-yaml`.
3. Bootstrap a minimal user-layer so `doctor` passes:
   ```bash
   cp config/profile.example.yml config/profile.yml
   cp config/sources.example.yml config/sources.yml
   cp config/keywords.example.yml config/keywords.yml
   cp modes/_profile.template.md modes/_profile.md
   ```
   Fill in at least enough of `config/profile.yml` (founder.name, interests.domains, one unfair_advantage) that `node scripts/doctor.mjs` exits 0.
4. **Make your change** in a feature branch.
5. **Smoke-test it** from the repo root:
   ```bash
   node scripts/doctor.mjs                                # must exit 0
   node scripts/merge-feed.mjs --validate                 # must print "OK"
   node scripts/scan-reddit.mjs --sub SaaS --dry-run      # if you touched a scanner
   node scripts/scan-jobs.mjs --dry-run                   # if you touched jobs
   ```
6. **Verify your change doesn't leak user data.** Run `git status` and confirm nothing from `config/profile.yml`, `config/sources.yml`, `config/keywords.yml`, `data/`, or any `opportunities/*/` subfolder is staged.
7. Open a PR with:
   - A clear description of what changed and why
   - Which layer the change affects (system / user)
   - How to reproduce the behavior you fixed or added

## Style

- **Node.js 20+.** Use ES modules (`.mjs`), top-level `await`, and built-in `fetch`.
- **Keep files focused.** One concern per file. If a file grows beyond 400 lines, consider whether it should split.
- **No comments explaining *what* code does** (the names should do that). Comments are for *why* — a non-obvious constraint, a workaround for a specific upstream bug, a subtle invariant.
- **Fail loudly, not silently.** If a config file is missing, exit with a helpful error. Don't swallow fetch errors or pretend dedup worked when it didn't.
- **Markdown as database.** Every output from every script must be human-readable markdown (or TSV with a documented schema). Never write binary blobs or opaque state.

## Questions

Open an issue with the `question` label. For broader design discussions, open an issue with `discussion`.

Thanks for reading this far.

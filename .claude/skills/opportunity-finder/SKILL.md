---
name: opportunity-finder
description: Find real-world problems worth solving as a startup — scan sources, triage candidates, devil's-advocate validate ideas
user_invocable: true
args: mode
argument-hint: "[scan | triage | validate | deep | opportunity | doctor | help]"
---

# opportunity-finder — Router

## Mode Routing

Determine the mode from `{{mode}}`:

| Input | Mode |
|---|---|
| (empty / no args) | `discovery` — show command menu |
| `scan` | `scan` |
| `triage` | `triage` |
| `validate` (optional `{N}` or slug) | `validate` |
| `deep` (optional `{N}` or free-text) | `deep` — problem-understanding research, no solutions |
| `opportunity` / `opp` / `status` / `list` | `opportunity` |
| `doctor` | run `node scripts/doctor.mjs` and print results |
| `merge {src} {tgt}` | Run `node scripts/merge-opportunities.mjs {src} {tgt}` via Bash. Report the script's output including the dry-run preview if the user passed `--dry-run`. Route the user's intent — if they say "merge opportunity X into Y" in natural language, invoke this. |
| `help` | show discovery menu |
| Pasted URL or problem quote (no sub-command) | **`auto-triage`** — create a single opportunity stub and route straight to `validate` |

**Auto-triage detection:** if `{{mode}}` is not a known sub-command and contains a URL (reddit.com, news.ycombinator.com, x.com, or any https://) or a multi-sentence problem description, treat it as a one-off candidate: create a stub in `opportunities/` with the quote/URL in the Evidence log, then immediately run `validate` on that stub.

If `{{mode}}` is not a sub-command and doesn't look like a URL or problem, show discovery.

---

## Session startup (BEFORE executing any mode)

Run the silent onboarding checks from `CLAUDE.md`:

1. Does `config/profile.yml` exist?
2. Does `config/sources.yml` exist?
3. Does `config/keywords.yml` exist?
4. Does `modes/_profile.md` exist? If not, silently copy from `modes/_profile.template.md`.
5. Do `data/` and `opportunities/` exist?

If any of profile / sources / keywords is missing, **STOP** and run onboarding per `CLAUDE.md` Step 1-4. Do not run scans, triage, or validation until onboarding is complete.

---

## Discovery Mode (no arguments)

Show this menu:

```
opportunity-finder — Command Center

Available commands:
  /opportunity-finder scan          → Run all scrapers (reddit/hn/web+newspapers/jobs) + process X and LinkedIn queues via WebFetch
  /opportunity-finder triage        → Read data/feed.md, apply source + influencer weights, pick real candidates, create opportunity stubs
  /opportunity-finder deep N        → Deep-research a problem (4-5 parallel subagents, no solutions — just map the territory)
  /opportunity-finder validate N    → Devil's-advocate walkthrough of opportunity N (problem → worth solving → MVP → PMF)
  /opportunity-finder opportunity   → Read-only status table across opportunities/
  /opportunity-finder doctor        → Smoke-test all config and data files
  /opportunity-finder help          → Show this menu

Paste a URL or a problem quote directly → auto-triage: create a stub and validate it.

Flow: scan → triage → [deep] → validate → opportunity
Customize: edit config/profile.yml, sources.yml (weights + influencers), keywords.yml, or modes/_profile.md
```

---

## Context Loading by Mode

After determining the mode, load the necessary files before executing.

### Modes that require `_shared.md` + their mode file:

Read `modes/_shared.md` + `modes/_profile.md` + `modes/{mode}.md`.

Applies to: `scan`, `triage`, `validate`, `deep`, `auto-triage`.

### Standalone modes (only their mode file):

Read `modes/{mode}.md`.

Applies to: `opportunity`.

### Scripted modes (no mode file):

Run directly from the skill router without loading a mode file:

- `doctor` → execute `node scripts/doctor.mjs` in the project root via Bash, surface the output, exit.

---

## Execution

After loading the right context:

1. Read `config/profile.yml` and `modes/_profile.md` at the start of every mode. The profile is the single source of truth for interests, deal-breakers, unfair advantages, and scoring weights. Never hardcode user-specific preferences — always read them at execution time.
2. Execute the instructions from the loaded mode file exactly as written.
3. Respect the Data Contract from `CLAUDE.md`: user-layer files get customizations, system-layer files never do.

## Rules

- **Never** edit `modes/_shared.md`, `CLAUDE.md`, this SKILL file, or any `*.mjs` script to encode user preferences. Those go in `modes/_profile.md` or `config/profile.yml`.
- **Never** fetch X from scripts. X URLs are only fetched by Claude via WebFetch during `scan` mode.
- **Never** invent quotes, numbers, or personas during triage or validation. If evidence is missing, score low and say so.
- **Never** auto-upgrade a validation verdict to Pursue to make the user feel good. A Kill today saves a year of wasted work.

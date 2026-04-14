# Opportunity {number} — {title}

> One-paragraph framing in plain language: who has the pain, what shape the solution probably takes, and the single line that makes it interesting. Replace this after triage. The full thesis lives in `opportunity.md`.

**Status:** Stub · Created {date} · Awaiting deep-research and validation
**Domain:** {domain}
**Owner:** {owner}
**Seed source:** <{source_url}>

---

## Kick-off for a new Claude session

If you are a fresh Claude session, a co-founder, or an investor reading this cold, do this in order:

1. Read **this file** for the shape of the opportunity (~2 min)
2. Read **`opportunity.md`** for the current verdict, problem core, evidence log, and validation log
3. Read **`research.md`** if it exists — the deep-research synthesis that maps the territory
4. Read **`config/profile.yml`** in the repo root for the founder's unfair-advantage stack and scoring weights
5. Glance at **`modes/_profile.md`** for learned framing, score overrides, and presentation rules

That's ~95% of the context any earlier session built up.

---

## What's in this folder

| File | Purpose |
|---|---|
| `README.md` | This file — handover + kick-off |
| `opportunity.md` | Verdict, problem core, evidence log, validation log |
| `research.md` | Deep-research synthesis (created by `/opportunity-finder deep {number}`) |
| `evidence/` | Optional cached quotes, screenshots, exports |

---

## Seed evidence

> {seed_quote}

Source: <{source_url}>

---

## The next three concrete actions

1. Run `/opportunity-finder deep {number}` to map the territory (no solutions — just landscape, personas, current players, why unsolved)
2. Run `/opportunity-finder validate {number}` for the devil's-advocate walkthrough (problem → worth solving → MVP → PMF) and a Verdict + Score
3. If Pursue, draft a 2-week MVP plan in `opportunity.md` §4 and list the first three real users you'd talk to

---

## Session history

- {date} — stub created from triage by {owner}; seed quote and source URL captured above

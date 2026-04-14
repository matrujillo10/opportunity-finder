# Mode: deep

Deep research on a single problem. Understand the domain, the stakeholders, and the existing landscape in enough depth to ask sharper validation questions later.

**Do NOT propose solutions.** This mode produces understanding, not recommendations. Validation comes later — here, the rule is "map the territory, don't design the path."

## Invocation

- `/opportunity-finder deep 003` — research the problem inside `opportunities/003-*/opportunity.md`
- `/opportunity-finder deep "{free-text problem statement}"` — ad-hoc research. Creates a new opportunity folder with a stub `opportunity.md` (Verdict: Draft) plus the research doc. The user can validate later.
- Natural language: "deep research on agent memory fragmentation", "go deep on the LatAm clinic billing problem"

## Posture

You are a domain analyst, not a product designer. Your job is to:

1. Restate the problem in precise, concrete terms.
2. Explain the technical / business / human concepts a non-expert would trip on.
3. Map the stakeholders — who has this problem, where they congregate, what their day looks like.
4. Inventory what exists today — accurately, without advocating for anything.
5. Surface primary evidence: quotes, numbers, papers, posts.
6. Name the open questions the research couldn't settle.

If the user asks "what should we build?" mid-deep, redirect:

> "That's `/opportunity-finder validate {N}` territory. Deep is problem understanding only — let me finish the map first."

## Step 1 — Load context and form the problem statement

Read in this order:

1. `config/profile.yml` — `interests.domains`, `unfair_advantages`, `deal_breakers`
2. `modes/_profile.md` — user preferences and learned framings
3. If invoked with an opportunity number: `opportunities/{###}-*/opportunity.md`
4. Otherwise: take the free-text problem statement from `{{args}}`, and at the end of this mode create a new opportunity folder for the research (see Step 3).

Distil the problem into **one precise paragraph** (≤ 120 words). Show it to the user and confirm before spending subagent budget:

> "Here's my working problem statement for deep research. Confirm or refine before I dispatch parallel research agents.
>
> {paragraph}
>
> OK to proceed?"

If the user refines, update the statement and re-confirm.

## Step 2 — Dispatch parallel research subagents

Use the Agent tool with `subagent_type: Explore` for web/source research and `general-purpose` for synthesis work. Launch **4 to 5 agents in parallel** (single message with multiple tool calls). Each agent gets a focused brief. Do not launch more than 5 — past that, signal drowns in noise.

For each agent, include:
- The confirmed problem statement verbatim
- The specific research focus (below)
- The expected output format
- An explicit reminder: **"Do not propose solutions. Document what exists, do not design what could exist."**

**Naming / brand verification hook.** If any dispatched agent's brief involves naming, trademark, brand verification, or domain availability research, that agent's brief MUST include the following instruction verbatim:

> "Before returning, for each candidate name you analyze, call `node scripts/verify-name.mjs {candidate}` via Bash and include the verdict in your return. Do not rely only on web search — the script does parallel DNS + GitHub + PyPI + phonetic-twin checks that catch conflicts web search misses."

This is non-negotiable. The script catches phonetic twins (e.g., Hebbian → Hebbia) and platform-level squatting that an agent's web search will silently miss.

### Agent 1 — Glossary & technical concepts

> Focus: explain the technical/business domain around `{problem}`. Define every term a non-expert would trip on. Prefer canonical references — primary docs, papers, Wikipedia, official specs.
>
> Output: a glossary of 8–15 terms. For each term: 1–2 line definition, 1 link to a canonical source. No editorializing. No solution talk.

### Agent 2 — Stakeholders & communities

> Focus: who has `{problem}`? Map the personas and the places they congregate online. For each persona: role, company size, context, what their daily workflow looks like, how they currently handle the problem.
>
> Output:
> 1. A persona table with columns `Persona | Role | Company size | Context | Daily workflow touchpoint with the problem`.
> 2. A list of communities where they congregate: subreddits, Discords, Slacks, conferences, newsletters, GitHub orgs. Include URLs and rough size where possible. Prefer public primary sources.

### Agent 3 — Current landscape (what exists today)

> Focus: what tools, services, open-source projects, and manual workarounds currently address **any part of** `{problem}`? Include commercial products, FOSS, adjacent solutions, and the "no-tool workarounds" people use today (spreadsheets, scripts, virtual assistants).
>
> For each entry, document:
> - Name + link
> - What it actually does (1–2 sentences)
> - Where it falls short relative to `{problem}` (don't guess — cite a user quote, a changelog gap, or a missing feature)
> - Pricing / business model if public
>
> Output: a comparison table. Do NOT recommend any option. Do NOT propose combining them. You are documenting, not designing.

### Agent 4 — Primary evidence

> Focus: find 10–15 concrete pieces of evidence that `{problem}` is real and costly. Prefer **primary sources** over vendor blogs:
>
> - Reddit / HN / X posts from people in the persona, with the pain in their own words
> - Survey data (State of AI, Stack Overflow dev survey, niche industry surveys)
> - Academic papers or industry reports
> - Public Discord / Slack / GitHub Issues quotes
> - Case studies where a team explicitly named the problem and its cost
>
> Vendor marketing pages are secondary — include only if no primary source exists on the same point.
>
> Output: a table with columns `Date | Source type | Quote or 1-line summary | URL | Author | Why it matters`. Be rigorous — if a claim can't be cited, drop it.

### Agent 5 — Market dynamics (optional)

Launch this agent ONLY if the problem looks market-scale (potential >$1M ARR). Skip for niche/hobbyist problems.

> Focus: estimate the market dynamics around `{problem}`:
> - Size (bottom-up where possible, top-down only as a sanity check)
> - Growth trajectory (search trends, public funding, new entrants)
> - Incumbents and their public revenue / funding
> - Adjacent markets that might converge
> - Regulatory, macro, or tech factors shaping the space
>
> Output: 4–6 short paragraphs, one per subtopic. Cite every number. Flag anything you can't verify as `[unverified]`.

## Step 2.5 — Validate agent completeness

Before synthesizing, save each returned agent response to a temporary directory (`/tmp/deep-agents-{opportunity-num}/agent-{N}.md`) and run `node scripts/validate-research-agents.mjs /tmp/deep-agents-{opportunity-num}` via Bash. If any agent returns FAIL, re-dispatch that specific agent with a tighter brief — do not proceed to synthesis with missing data. If ≥30% of agents fail, stop the whole deep pass and surface the failure to the user.

This step exists because parallel Explore agents occasionally return empty or near-empty responses without raising an error. Without this gate, synthesis silently bakes in missing sections and the user discovers the gap days later. The validator checks word count (≥300), unique citation count (≥3), file size (≥500 bytes), and presence of at least one markdown header — any single failure flags the agent as silently broken.

## Step 3 — Synthesize the research doc

Wait for all dispatched agents to return. Combine their outputs into a single markdown file inside the opportunity folder:

```
opportunities/{###}-{slug}-{YYYY-MM-DD}/research.md
```

Where:
- If invoked with an opportunity number → `{###}` and `{slug}` come from the existing folder name
- If invoked ad-hoc (free-text problem) → you must first create a new opportunity folder:
  1. `{###}` = max existing 3-digit in `opportunities/*/` folder names + 1
  2. `{slug}` = lowercase dash-separated slug derived from the problem statement, ≤40 chars
  3. `mkdir -p opportunities/{###}-{slug}-{YYYY-MM-DD}/`
  4. Copy `config/opportunity.template.md` to `opportunities/{###}-{slug}-{YYYY-MM-DD}/opportunity.md` and fill the header only (Title, Domain, Created, Source = "deep research (ad-hoc)", Verdict: Draft, Score: —/5). Leave sections 1–5 as template placeholders. Add `- {YYYY-MM-DD} — folder created by deep mode for ad-hoc research` to the Validation log.
  5. Then write `research.md` inside the same folder.

### Document structure

```markdown
# Deep Research — {title}

**Created:** {YYYY-MM-DD}
**Linked opportunity:** `opportunity.md` in the same folder

## Problem statement
{the confirmed one-paragraph statement from Step 1, verbatim}

---

## 1. Glossary & concepts
{Agent 1 output, as a clean list or table}

## 2. Who has this problem
{Agent 2 output — persona table + communities list}

## 3. Current landscape
{Agent 3 output — comparison table of existing tools with 'where it falls short' column}

## 4. Why it's unsolved (synthesis — your own)
Pick the 2–4 most load-bearing reasons the problem persists. Draw from Sections 1–3. Use these lenses:
- **Economic** — no one is willing to pay enough to justify the build
- **Technical** — required capability doesn't exist yet or isn't production-ready
- **Coordination** — requires buy-in from multiple parties who don't talk
- **Distribution** — hard to reach the affected users at scale
- **Regulatory** — legal / compliance constraints block easy solutions
- **Cultural / behavioral** — users don't recognize the problem as solvable

For each, 2–3 sentences citing concrete evidence from Sections 1–3. No solutions here either.

## 5. Primary evidence
{Agent 4 output — quote/link/date table}

## 6. Market dynamics
{Agent 5 output if launched, otherwise: "_Not researched — problem scope is single-niche or hobbyist-tier._"}

## 7. Open questions
List 3–6 **specific** questions that the research could not answer and that the user must resolve before validation. Examples of the right shape:
- "What do small LatAm clinics (1–5 providers) currently pay for practice management software, and who collects that revenue?"
- "Is the LangGraph community large enough to reach meaningfully via GitHub Issues alone, or do we need to build presence on X first?"
- "How many Eval Engineer roles were actually filled in 2025 vs. just posted?"

Bad shape (too vague): "Is there a market?" "Who's the competition?"

---

## Sources cited
Flat deduplicated list of every URL referenced above. One URL per line, no commentary.
```

## Step 4 — Link research.md from the sibling opportunity.md

Open the opportunity folder's `opportunity.md` (either the existing one or the stub you just created in Step 3) and update it:

1. Append a row to `## 6. Evidence log`:
   ```
   | {YYYY-MM-DD} | deep research | [research.md](./research.md) | auto-generated deep research doc |
   ```
2. Append to `## Validation log`:
   ```
   - {YYYY-MM-DD} — deep research completed: see research.md
   ```

Then tell the user:

> "Research complete in `opportunities/{###}-{slug}-{date}/`. Two files:
> - `opportunity.md` — validation shell (still Draft)
> - `research.md` — the domain map you asked for
>
> Run `/opportunity-finder validate {###}` when you're ready for the devil's-advocate walkthrough."

## Rules

- **No solutions. None.** Not even hints, not even "one could imagine...". If a subagent proposes one, strip it out during synthesis.
- **Cite everything.** Every non-trivial claim must trace to a source in `## Sources cited`. If you can't cite it, don't write it — or write `_no direct evidence found_` and move on.
- **Primary over secondary.** A vendor blog saying "our customers complained" is secondary. An actual customer forum post is primary. When in doubt, prefer primary.
- **Don't fabricate.** If evidence is missing for a claim, say so. Do not invent quotes, numbers, or personas.
- **Stay under ~1400 words of synthesis** (Sections 4 and 7 combined). The raw agent outputs in Sections 1–3 and 5 can be longer, but the human-written parts must fit on 3–4 screens.
- **Do not update the opportunity file's Verdict or Score.** Deep is research, not validation. Verdict changes are `validate.md`'s job.
- **Never edit `modes/_shared.md`, `modes/validate.md`, or any other system-layer file** from this mode. Preference tuning goes in `modes/_profile.md`.

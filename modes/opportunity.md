# Mode: opportunity

Read-only status view across everything in `opportunities/`.

## Data model reminder

Each opportunity is a folder:

```
opportunities/{###}-{slug}-{YYYY-MM-DD}/
├── opportunity.md      # main validation file (required)
├── research.md         # deep research (optional)
├── README.md           # handover / one-line summary (optional)
└── evidence/           # optional
```

## Inputs

- Every immediate subdirectory of `opportunities/`.
- For each one: `opportunity.md` (required), and optionally `research.md` and/or `README.md`.
- Today's date (use the session date; you can shell out with `date +%Y-%m-%d` if you need it).

## Steps

1. **List folders.** Enumerate every immediate subdirectory of `opportunities/` (skip `.gitkeep` and any dotfiles). Each one is a candidate row.

2. **Parse each `opportunity.md` header block.** For every folder, read `opportunity.md` and extract:
   - `{###}` from the folder name (e.g. `003`)
   - `{slug}` from the folder name (the dash-separated middle segment, minus the trailing `-YYYY-MM-DD`)
   - `**Verdict:**` line — defaults to `Draft` if the line is missing
   - `**Score:**` line — defaults to `—/5` if the line is missing
   - `**Domain:**` line
   - `**Created:**` line
   - `**Source:**` line
   - The last entry under `## Validation log` → `last_touched` (the `YYYY-MM-DD` at the start of the bullet)
   - If `opportunity.md` itself is missing, mark the row `Draft` with the note `no opportunity.md yet` and keep it in the table — do not drop it silently.

3. **Compute the Research glyph.** For each folder, check whether `research.md` exists. If it does, get its modification time (e.g. via `stat -f %m {folder}/research.md` on macOS, or `Date.parse` of an `ls -l` line, or any equivalent). Compare the mtime to today and pick exactly one glyph:

   | Glyph | Condition |
   |---|---|
   | `—` | `research.md` does not exist |
   | `🔍 new` | mtime is **less than 7 days** old |
   | `✓ ok` | mtime is **7 to 29 days** old (inclusive of 7, exclusive of 30) |
   | `⚠ stale` | mtime is **30 days or more** old |

   Use whole-day arithmetic: `age_days = floor((today - mtime) / 1 day)`. A file written earlier today counts as `age_days = 0` → `🔍 new`.

4. **Resolve the display title.** For each folder, choose the Title cell as follows:
   - If `README.md` exists in the folder, read it and grab the **first** line that starts with `# ` (a top-level H1). Strip the leading `# ` and any trailing whitespace. Use that as the title.
   - Otherwise, fall back to the existing behavior: use the title line from `opportunity.md` (the first `# ` H1 inside that file).
   - If neither file yields an H1, fall back to the folder slug.

   This means a README.md handover doc can override the in-table label without rewriting `opportunity.md`. The README is optional — opportunities that don't have one are unaffected.

5. **Sort.** Order rows by verdict bucket **Pursue → Park → Draft → Kill**, then by score descending within each bucket, then by `{###}` ascending as a final tiebreak.

6. **Print the table.** One markdown table with this exact schema:

   ```
   | # | Title | Domain | Verdict | Score | Research | Created | Source |
   |---|-------|--------|---------|-------|----------|---------|--------|
   ```

   Then, immediately under the table, print this footnote verbatim:

   > **Research column:** `—` no research.md · `🔍 new` < 7 days old · `✓ ok` 7–29 days old · `⚠ stale` ≥ 30 days old. Title falls back from `README.md` H1 → `opportunity.md` H1 → folder slug.

7. **Print a 1-line summary** under the footnote: `{P} Pursue · {K} Park · {D} Draft · {X} Kill — {total}`.

## Output

A single markdown table with the schema above, followed by the glyph footnote and the summary line. Nothing else — no commentary, no recommendations. This mode is a status mirror, not an editor.

## Rules

- This mode is **strictly read-only**. Never modify any file in any `opportunities/` subfolder, and never modify `README.md`, `research.md`, or `opportunity.md`. Reading mtime does not count as modification.
- If `opportunities/` has no subfolders, say so plainly and suggest `/opportunity-finder scan` or `/opportunity-finder triage`. Do not print an empty table.
- If a folder is missing `opportunity.md`, include it as a `Draft` row with the note `no opportunity.md yet`.
- If `research.md` is missing, the Research cell is `—`. Do not invent freshness for files that don't exist.
- If `README.md` is missing, just use the `opportunity.md` H1 — no warning, no marker. The README is purely optional.
- Do not narrate the steps. Print the table, footnote, and summary line. That's the whole output.

## Worked example

For the current pipeline (001 parked, 002 merged into 003, 003 active with both research and README, all created on 2026-04-13 with `research.md` files written the same day), running this mode close to the creation date would produce:

```
| #   | Title                                          | Domain       | Verdict           | Score | Research | Created    | Source |
|-----|------------------------------------------------|--------------|-------------------|-------|----------|------------|--------|
| 001 | AI Company Support: Customer Pain Pattern      | customer-ops | Park              | 3.4/5 | 🔍 new   | 2026-04-13 | reddit |
| 002 | LangChain Cross-Session Agent State Mgmt       | ai-infra     | Park (merged→003) | 3.2/5 | 🔍 new   | 2026-04-13 | hn     |
| 003 | Resonance — Outcome-Weighted Memory for Agents | ai-infra     | Draft             | —/5   | 🔍 new   | 2026-04-13 | hn     |

> **Research column:** `—` no research.md · `🔍 new` < 7 days old · `✓ ok` 7–29 days old · `⚠ stale` ≥ 30 days old. Title falls back from `README.md` H1 → `opportunity.md` H1 → folder slug.

0 Pursue · 2 Park · 1 Draft · 0 Kill — 3
```

Notes on the example:
- Sort order obeys the bucket rule: Park (001 score 3.4 → 002 score 3.2) comes before Draft (003), and there are no Pursue or Kill rows.
- `003`'s Title comes from its `README.md` H1 (the handover doc title), not from `opportunity.md`. `001` and `002` fall back to `opportunity.md` because they have no `README.md`.
- All three `research.md` files are dated 2026-04-13, so within the first week of that date they all show `🔍 new`. Two weeks later they would shift to `✓ ok`; a month later, to `⚠ stale`.
- `002` is a Park because it was merged into `003`; the merge note lives in `opportunity.md`'s Verdict line and is preserved verbatim in the Verdict column.

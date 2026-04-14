# `build_deck.py` — spec reference

`scripts/build_deck.py` is the consolidated, general-purpose deck builder for
the opportunity-finder workspace. It reads a YAML spec, emits a 16:9 PPTX
using the canonical design tokens, and (optionally) exports a PDF and renders
PNG previews for visual QA.

This file replaces the per-deck Python scripts that used to live under
`opportunities/<id>/build_deck.py`. The reference scripts at
`opportunities/003-resonance-outcome-weighted-memory-2026-04-13/build_deck.py`
and `.../build_plan_deck.py` are kept as historical artifacts — they
demonstrate layouts that are not yet supported in v1 (see
[v2 extensions](#v2-extensions)).

---

## Invocation

```bash
python3 scripts/build_deck.py --spec <spec.yml> \
                              [--output <path>] \
                              [--pdf] \
                              [--validate] \
                              [--preview]
```

| Flag | Effect |
|---|---|
| `--spec` (required) | Path to the YAML deck spec. |
| `--output` | Output PPTX path. Defaults to `<spec-basename>.pptx` in the spec's directory. |
| `--pdf` | Also export a PDF next to the PPTX, using the best available engine. |
| `--validate` | Run post-build checks (slide count, text overflow, textbox overlap). Non-zero exit on failure. |
| `--preview` | After building the PDF, render each page to `/tmp/deck-preview/<basename>_slide_NN.png` at 110 dpi. Implies `--pdf` (the script will fail if `--preview` is passed alone). |

`build_deck.py` only depends on `python-pptx`, `PyYAML`, and `PyMuPDF`
(all already pinned in this workspace). It is fully standalone — no shared
helpers from the per-opportunity scripts are imported.

---

## Spec format

Specs are YAML. The top-level shape is:

```yaml
meta:
  title: "Etch Recruitment Deck"      # human label, not used by the builder
  total_slides: 10                     # optional — used by --validate
  footer_label: "ETCH  ·  CONFIDENTIAL  ·  APRIL 2026"

slides:
  - type: cover
    ...
  - type: content
    ...
  - type: contact
    ...
```

If `meta.footer_label` is omitted, content slides fall back to a generic
`DECK · CONFIDENTIAL · DRAFT` strip.

A minimal end-to-end spec lives at `scripts/examples/sample-deck.yml`.

### Supported slide types (v1)

| `type` | Use for |
|---|---|
| `cover` | Title / wordmark slide. Dark or white background, vertical accent bar, three bottom-meta columns. |
| `content` | Standard mid-deck slide: chapter label, headline, body block, footer with page number. |
| `contact` | Closing slide. Headline + name + email + location + CTA strip. Dark or white background. |

#### `cover`

| Field | Type | Notes |
|---|---|---|
| `background` | `dark` \| `white` | Default `dark`. Drives whether wordmark, meta lines, and rules are inverted. |
| `wordmark` | string | Massive display text (170pt). Keep ≤ 6 characters. |
| `tagline` | string | Italic line below the wordmark (22pt). |
| `meta_top` | string | Letter-spaced mono strip at the top edge. |
| `meta_bottom_left` | list[string] | Up to 2 lines: line 1 is bold mono, line 2 is italic body. |
| `meta_bottom_center` | list[string] | Same shape as `meta_bottom_left`. |
| `meta_bottom_right` | list[string] | Same shape, right-aligned. Line 1 picks up the accent color. |

#### `content`

| Field | Type | Notes |
|---|---|---|
| `chapter.numeral` | string | Roman numeral, e.g. `I.`, `II.` Italic accent color. |
| `chapter.label` | string | Mono caps label, letter-spaced, with hairline rule below. |
| `headline` | string | Display text (36pt bold). Single line preferred. |
| `body` | string | Body block (16pt). Multi-paragraph YAML literals work fine — use `>` or `\|`. |

The footer (page number + footer label) is drawn automatically.

#### `contact`

| Field | Type | Notes |
|---|---|---|
| `background` | `dark` \| `white` | Default `dark`. |
| `headline` | string | Display text (54pt bold). |
| `contact_name` | string | Mono accent color. |
| `contact_email` | string | Mono, secondary color. |
| `contact_location` | string | Italic body, secondary color. |
| `cta` | string | Italic line in the bottom strip. |

---

## Design tokens

These values are hardcoded; v1 intentionally does not expose them as spec
fields. The visual identity is part of the contract.

| Token | Hex | Use |
|---|---|---|
| `INK` | `#0F172A` | Slate-900 — primary text on white, primary fill on dark. |
| `INK_2` | `#1E293B` | Slate-800 — body copy. |
| `WHITE` | `#FFFFFF` | White slides, wordmark on dark. |
| `BG` | `#FAFAF9` | Neutral-50 — alternate light background. |
| `ACCENT` | `#B91C1C` | Red-700 oxblood — chapter numerals, key text. |
| `ACCENT_2` | `#DC2626` | Red-600 — accent bars, hot meta. |
| `MUTED` | `#64748B` | Slate-500 — captions, footer label. |
| `SUBTLE` | `#94A3B8` | Slate-400 — secondary text on dark. |
| `RULE` | `#E2E8F0` | Slate-200 — hairlines on white. |
| `DARK_RULE` | `#334455` | Hairlines on dark. |
| `SLATE_300` | `#CBD5E1` | Tagline color on dark. |

Phase colors (used by v2 plan-deck layouts, registered now so callers can
reference them once those ship): `PHASE_BUILD #1E406F`,
`PHASE_LAUNCH #8A1D16`, `PHASE_PILOT #92400E`, `PHASE_RAISE #14532E`.

### Fonts and dimensions

| | Value |
|---|---|
| Display / body font | `Helvetica Neue` |
| Mono font | `Menlo` |
| Slide size | 13.333 × 7.5 in (16:9 widescreen) |

---

## PDF export

`--pdf` and `--preview` both trigger a PPTX → PDF conversion. The engine is
picked at runtime:

```python
def pick_pdf_engine():
    if shutil.which("soffice"):
        return "libreoffice"
    if platform.system() == "Darwin" and os.path.exists("/Applications/Keynote.app"):
        return "keynote"
    return None
```

If neither is available, the script exits with:

> No PDF engine found. Install LibreOffice (`brew install --cask libreoffice`)
> or run on macOS with Keynote.

### LibreOffice path

```bash
soffice --headless --convert-to pdf --outdir <outdir> <pptx>
```

Headless, fast, deterministic. Preferred when available.

### Keynote path (macOS fallback)

Keynote is more accurate for fonts that LibreOffice doesn't have, but its
AppleScript bridge is fragile. The script wraps the same pattern documented
in `opportunities/003-.../README.md`:

1. **Pre-launch Keynote** with `open -a Keynote`. Without this you get
   `-600 Application isn't running`.
2. AppleScript: `activate`, close any existing documents, `open POSIX file`
   the PPTX, **`delay 14`** to let import finish, then export to PDF.
3. Use `front document` (not a stored variable). The document reference
   goes stale otherwise → `-1728 Can't get document id`.
4. **Retry up to 2 times** on failure, re-warming Keynote between attempts.

If both attempts fail, the script raises `RuntimeError` with the AppleScript
stderr attached.

### Caveats

- Keynote cold-start can take 10-20 seconds. Expect a slow first run.
- LibreOffice does not ship Helvetica Neue on most Linux boxes; the PDF will
  fall back to a similar sans-serif. PNG preview is still useful for
  checking layout collisions, just not for final font fidelity.
- PNG previews land in `/tmp/deck-preview/` — outside the repo, intentional.

---

## Validation rules

`--validate` runs three checks against the in-memory presentation:

1. **Slide count** — if `meta.total_slides` is declared, the actual slide
   count must match. **FAIL** on mismatch.
2. **Textbox overflow** — for every textbox, the script estimates rendered
   height with the heuristic
   `estimated_height_pt = num_lines × font_size_pt × 1.3`
   where `num_lines = ceil(len(text) / (width_in × 8))`. If the estimate
   exceeds the textbox's own height, emit a **WARN**.
3. **Textbox overlap** — pairwise compare every textbox on each slide. If
   two bounding boxes intersect, emit a **WARN**.

Output is one of:

- `✓ PASS` (no warnings, no failures)
- `⚠ N WARNINGS` (only warnings, exit 0)
- `✗ FAIL` (one or more failures, exit 1)

The overlap and overflow heuristics are intentionally conservative and will
flag intentional tight-meta layouts (e.g. the cover slide's three-column
bottom strip). Treat warnings as a prompt to eyeball the PNG previews, not
as bugs.

---

## v2 extensions

The reference scripts at
`opportunities/003-resonance-outcome-weighted-memory-2026-04-13/build_deck.py`
and `.../build_plan_deck.py` use several layouts that v1 does **not** yet
support:

- **3-block content** — three columns of headline + body, often with a
  rule above each block.
- **2-column layout** — left-anchored headline + body, right-anchored
  callout / quote.
- **Gantt timeline hero** — phased timeline with phase-colored rectangles
  and milestone diamonds. Used as the centerpiece of the plan deck.
- **Quote grid** — 2×2 grid of pull-quotes with attribution lines.
- **Quadrant grid** — labeled 2×2 matrix with chapter-style axis labels.
- **Timeline row** — narrow horizontal strip of dated milestones across
  the full slide width.

If you need any of these today, copy `build_deck.py` or `build_plan_deck.py`
from `opportunities/003-resonance-outcome-weighted-memory-2026-04-13/` as a
template and customize directly. They use the same design tokens and
helpers documented above, so the visual language stays consistent with
anything `build_deck.py` produces.

When these layouts are promoted to v1, they will be addressable as new
`type:` values in the spec. The token names and colors will not change.

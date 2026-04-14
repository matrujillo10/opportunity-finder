#!/usr/bin/env python3
"""build_deck.py — General-purpose deck builder for the opportunity-finder workspace.

Consolidates the per-deck Python scripts that previously lived under
`opportunities/<id>/build_deck.py`. Reads a YAML spec describing the slides,
emits a 16:9 PPTX using the canonical design tokens (slate + white + oxblood,
Helvetica Neue + Menlo), and optionally renders the PDF (via LibreOffice or
Keynote) and PNG previews (via PyMuPDF) for visual QA.

CLI:

    python3 scripts/build_deck.py --spec <spec.yml>
                                  [--output <path>]
                                  [--pdf]
                                  [--validate]
                                  [--preview]

v1 supports three slide types: cover, content, contact. More elaborate
layouts (gantt, quadrant, multi-column, quote grids) used by the opportunity
003 decks are documented as v2 extensions in `scripts/deck_schema.md`.
"""

from __future__ import annotations

import argparse
import math
import os
import platform
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

try:
    import yaml  # PyYAML
except ImportError:  # pragma: no cover
    yaml = None

from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.enum.shapes import MSO_SHAPE
from pptx.oxml.ns import qn
from lxml import etree

# ══════════════════════════════════════════════════════════════════════
# DESIGN TOKENS — copied verbatim from the opportunity 003 reference deck.
# These are intentionally NOT configurable in v1: the visual identity is
# part of the contract. If you need other colors, fork v2.
# ══════════════════════════════════════════════════════════════════════

INK = RGBColor(0x0F, 0x17, 0x2A)  # slate-900
INK_2 = RGBColor(0x1E, 0x29, 0x3B)  # slate-800
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
BG = RGBColor(0xFA, 0xFA, 0xF9)  # neutral-50
ACCENT = RGBColor(0xB9, 0x1C, 0x1C)  # red-700  (oxblood)
ACCENT_2 = RGBColor(0xDC, 0x26, 0x26)  # red-600
MUTED = RGBColor(0x64, 0x74, 0x8B)  # slate-500
SUBTLE = RGBColor(0x94, 0xA3, 0xB8)  # slate-400
RULE = RGBColor(0xE2, 0xE8, 0xF0)  # slate-200
DARK_RULE = RGBColor(0x33, 0x44, 0x55)
SLATE_300 = RGBColor(0xCB, 0xD5, 0xE1)

# Phase colors — used by v2 plan-deck layouts. Defined here so callers
# can reference them by name once those layouts ship.
PHASE_BUILD = RGBColor(0x1E, 0x40, 0x6F)
PHASE_LAUNCH = RGBColor(0x8A, 0x1D, 0x16)
PHASE_PILOT = RGBColor(0x92, 0x40, 0x0E)
PHASE_RAISE = RGBColor(0x14, 0x53, 0x2E)

DISPLAY_FONT = "Helvetica Neue"
BODY_FONT = "Helvetica Neue"
MONO_FONT = "Menlo"

SLIDE_W = 13.333
SLIDE_H = 7.5

# ══════════════════════════════════════════════════════════════════════
# LOW-LEVEL HELPERS — extracted from the per-deck scripts so the same
# primitives drive every slide type.
# ══════════════════════════════════════════════════════════════════════


def kill_shadow(shape) -> None:
    """python-pptx adds a default shadow to shapes; strip it."""
    spPr = shape._element.spPr
    for el in spPr.findall(qn("a:effectLst")):
        spPr.remove(el)
    etree.SubElement(spPr, qn("a:effectLst"))


def rect(slide, x, y, w, h, *, fill=INK, line=None):
    r = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h)
    )
    r.fill.solid()
    r.fill.fore_color.rgb = fill
    if line is None:
        r.line.fill.background()
    else:
        r.line.color.rgb = line
        r.line.width = Pt(0.75)
    kill_shadow(r)
    return r


def hline(slide, x, y, w, *, color=INK, weight=1.0):
    ln = slide.shapes.add_connector(1, Inches(x), Inches(y), Inches(x + w), Inches(y))
    ln.line.color.rgb = color
    ln.line.width = Pt(weight)
    return ln


def text(
    slide,
    x,
    y,
    w,
    h,
    body,
    *,
    font=BODY_FONT,
    size=14,
    bold=False,
    italic=False,
    color=INK,
    align=PP_ALIGN.LEFT,
    anchor=MSO_ANCHOR.TOP,
    line_spacing=1.2,
    letter_spacing=None,
):
    tb = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = Pt(0)
    tf.margin_right = Pt(0)
    tf.margin_top = Pt(0)
    tf.margin_bottom = Pt(0)
    p = tf.paragraphs[0]
    p.alignment = align
    p.line_spacing = line_spacing
    run = p.add_run()
    run.text = body
    run.font.name = font
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    if letter_spacing is not None:
        rPr = run._r.get_or_add_rPr()
        rPr.set("spc", str(letter_spacing))
    return tb


# ══════════════════════════════════════════════════════════════════════
# SLIDE COMPONENTS
# ══════════════════════════════════════════════════════════════════════


def chapter(slide, numeral, label, *, color=ACCENT, top=0.55):
    """Top-of-slide chapter label: 'I.  THE PROBLEM'."""
    text(
        slide,
        0.5,
        top,
        0.7,
        0.32,
        numeral,
        size=13,
        italic=True,
        color=color,
        font=DISPLAY_FONT,
        line_spacing=1,
    )
    text(
        slide,
        1.15,
        top + 0.04,
        10,
        0.28,
        label,
        size=9,
        bold=True,
        color=INK,
        font=MONO_FONT,
        letter_spacing=220,
        line_spacing=1,
    )
    hline(slide, 0.5, top + 0.45, 12.333, color=RULE, weight=0.75)


def footer(slide, num, total, label):
    hline(slide, 0.5, 7.05, 12.333, color=RULE, weight=0.5)
    text(
        slide,
        0.5,
        7.15,
        8,
        0.25,
        label,
        size=7,
        color=MUTED,
        font=MONO_FONT,
        line_spacing=1,
        letter_spacing=120,
    )
    text(
        slide,
        12,
        7.15,
        0.83,
        0.25,
        f"{num:02d} / {total:02d}",
        size=7,
        color=MUTED,
        font=MONO_FONT,
        align=PP_ALIGN.RIGHT,
        line_spacing=1,
        letter_spacing=120,
    )


# ══════════════════════════════════════════════════════════════════════
# SLIDE BUILDERS
# ══════════════════════════════════════════════════════════════════════


def build_cover(prs, slide_spec, *, footer_label, num, total):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    bg_kind = slide_spec.get("background", "dark")
    fill = INK if bg_kind == "dark" else WHITE
    rect(s, 0, 0, SLIDE_W, SLIDE_H, fill=fill)

    on_dark = bg_kind == "dark"
    rule_color = DARK_RULE if on_dark else RULE
    meta_top_color = SUBTLE if on_dark else MUTED
    wordmark_color = WHITE if on_dark else INK
    tagline_color = SLATE_300 if on_dark else MUTED
    name_color = WHITE if on_dark else INK
    secondary_color = SUBTLE if on_dark else MUTED
    accent_text_color = ACCENT_2 if on_dark else ACCENT

    hline(s, 0.5, 0.5, 12.333, color=rule_color, weight=0.5)
    hline(s, 0.5, 7.0, 12.333, color=rule_color, weight=0.5)

    meta_top = slide_spec.get("meta_top", "")
    if meta_top:
        text(
            s,
            0.5,
            0.62,
            12.333,
            0.3,
            meta_top,
            size=8,
            color=meta_top_color,
            font=MONO_FONT,
            letter_spacing=260,
            line_spacing=1,
        )

    rect(s, 0.5, 2.85, 0.08, 1.7, fill=ACCENT_2)

    wordmark = slide_spec.get("wordmark", "")
    if wordmark:
        text(
            s,
            0.85,
            2.5,
            12,
            2.5,
            wordmark,
            size=170,
            bold=True,
            color=wordmark_color,
            font=DISPLAY_FONT,
            line_spacing=0.9,
            letter_spacing=-280,
        )

    tagline = slide_spec.get("tagline", "")
    if tagline:
        text(
            s,
            0.9,
            5.05,
            12,
            0.55,
            tagline,
            size=22,
            italic=True,
            color=tagline_color,
            font=DISPLAY_FONT,
            line_spacing=1,
        )

    hline(s, 0.5, 6.2, 12.333, color=rule_color, weight=0.5)

    def _meta_block(x, w, lines, align, primary_color):
        if not lines:
            return
        first = lines[0]
        text(
            s,
            x,
            6.35,
            w,
            0.3,
            first,
            size=10,
            bold=True,
            color=primary_color,
            font=MONO_FONT,
            letter_spacing=200,
            align=align,
            line_spacing=1,
        )
        if len(lines) > 1:
            text(
                s,
                x,
                6.62,
                w,
                0.3,
                lines[1],
                size=10,
                color=secondary_color,
                font=BODY_FONT,
                italic=True,
                align=align,
                line_spacing=1,
            )

    _meta_block(
        0.5,
        4,
        slide_spec.get("meta_bottom_left") or [],
        PP_ALIGN.LEFT,
        name_color,
    )
    _meta_block(
        4.9,
        4.5,
        slide_spec.get("meta_bottom_center") or [],
        PP_ALIGN.LEFT,
        name_color,
    )
    _meta_block(
        9.3,
        3.533,
        slide_spec.get("meta_bottom_right") or [],
        PP_ALIGN.RIGHT,
        accent_text_color,
    )
    return s


def build_content(prs, slide_spec, *, footer_label, num, total):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    rect(s, 0, 0, SLIDE_W, SLIDE_H, fill=WHITE)

    chap = slide_spec.get("chapter")
    if chap:
        chapter(s, chap.get("numeral", ""), chap.get("label", ""))

    headline = slide_spec.get("headline", "")
    if headline:
        text(
            s,
            0.5,
            1.45,
            12.333,
            1.0,
            headline,
            size=36,
            bold=True,
            color=INK,
            font=DISPLAY_FONT,
            line_spacing=1.05,
        )

    body = slide_spec.get("body", "")
    if body:
        text(
            s,
            0.5,
            2.85,
            12.333,
            3.8,
            body,
            size=16,
            color=INK_2,
            font=BODY_FONT,
            line_spacing=1.4,
        )

    footer(s, num, total, footer_label)
    return s


def build_contact(prs, slide_spec, *, footer_label, num, total):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    bg_kind = slide_spec.get("background", "dark")
    fill = INK if bg_kind == "dark" else WHITE
    rect(s, 0, 0, SLIDE_W, SLIDE_H, fill=fill)

    on_dark = bg_kind == "dark"
    headline_color = WHITE if on_dark else INK
    secondary_color = SLATE_300 if on_dark else MUTED
    accent_text_color = ACCENT_2 if on_dark else ACCENT
    rule_color = DARK_RULE if on_dark else RULE

    hline(s, 0.5, 0.5, 12.333, color=rule_color, weight=0.5)
    rect(s, 0.5, 2.6, 0.08, 1.5, fill=ACCENT_2)

    headline = slide_spec.get("headline", "")
    if headline:
        text(
            s,
            0.85,
            2.5,
            12,
            1.2,
            headline,
            size=54,
            bold=True,
            color=headline_color,
            font=DISPLAY_FONT,
            line_spacing=1,
            letter_spacing=-60,
        )

    name = slide_spec.get("contact_name", "")
    if name:
        text(
            s,
            0.85,
            4.1,
            12,
            0.5,
            name,
            size=18,
            bold=True,
            color=accent_text_color,
            font=MONO_FONT,
            letter_spacing=200,
            line_spacing=1,
        )

    email = slide_spec.get("contact_email", "")
    if email:
        text(
            s,
            0.85,
            4.65,
            12,
            0.4,
            email,
            size=14,
            color=secondary_color,
            font=MONO_FONT,
            line_spacing=1,
        )

    location = slide_spec.get("contact_location", "")
    if location:
        text(
            s,
            0.85,
            5.05,
            12,
            0.4,
            location,
            size=12,
            italic=True,
            color=secondary_color,
            font=BODY_FONT,
            line_spacing=1,
        )

    cta = slide_spec.get("cta", "")
    if cta:
        hline(s, 0.5, 6.2, 12.333, color=rule_color, weight=0.5)
        text(
            s,
            0.5,
            6.35,
            12.333,
            0.4,
            cta,
            size=14,
            italic=True,
            color=secondary_color,
            font=DISPLAY_FONT,
            align=PP_ALIGN.CENTER,
            line_spacing=1,
        )

    # Cover-style decks usually skip the page-number footer on contact slides
    # when the background is dark, but we still draw it for consistency.
    if not on_dark:
        footer(s, num, total, footer_label)
    return s


SLIDE_BUILDERS = {
    "cover": build_cover,
    "content": build_content,
    "contact": build_contact,
}


# ══════════════════════════════════════════════════════════════════════
# SPEC LOADING
# ══════════════════════════════════════════════════════════════════════


def load_spec(spec_path: Path) -> dict[str, Any]:
    raw = spec_path.read_text(encoding="utf-8")
    if yaml is None:
        # Fallback: allow a JSON spec if PyYAML is missing.
        import json

        return json.loads(raw)
    return yaml.safe_load(raw)


def build_presentation(spec: dict[str, Any]) -> Presentation:
    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W)
    prs.slide_height = Inches(SLIDE_H)

    meta = spec.get("meta", {}) or {}
    footer_label = meta.get("footer_label", "DECK  ·  CONFIDENTIAL  ·  DRAFT")

    slides = spec.get("slides", []) or []
    total = meta.get("total_slides") or len(slides)

    for i, slide_spec in enumerate(slides, start=1):
        kind = slide_spec.get("type", "content")
        builder = SLIDE_BUILDERS.get(kind)
        if builder is None:
            raise ValueError(
                f"Slide {i}: unknown type {kind!r}. "
                f"Supported in v1: {sorted(SLIDE_BUILDERS)}"
            )
        builder(
            prs,
            slide_spec,
            footer_label=footer_label,
            num=i,
            total=total,
        )

    return prs


# ══════════════════════════════════════════════════════════════════════
# VALIDATION
# ══════════════════════════════════════════════════════════════════════


@dataclass
class ValidationReport:
    failures: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def fail(self, msg: str) -> None:
        self.failures.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)

    def summarize(self) -> int:
        if self.failures:
            print(
                f"\u2717 FAIL ({len(self.failures)} errors, "
                f"{len(self.warnings)} warnings)"
            )
            for f in self.failures:
                print(f"  FAIL  {f}")
            for w in self.warnings:
                print(f"  WARN  {w}")
            return 1
        if self.warnings:
            print(f"\u26a0 {len(self.warnings)} WARNINGS")
            for w in self.warnings:
                print(f"  WARN  {w}")
            return 0
        print("\u2713 PASS")
        return 0


def _emu_to_in(emu: int | None) -> float:
    if emu is None:
        return 0.0
    return emu / 914400.0


def _textbox_iter(slide):
    for shape in slide.shapes:
        if not shape.has_text_frame:
            continue
        text_str = shape.text_frame.text or ""
        if not text_str.strip():
            continue
        # Pick the largest font size present in the text frame.
        sizes = []
        for para in shape.text_frame.paragraphs:
            for run in para.runs:
                if run.font.size:
                    sizes.append(run.font.size.pt)
        font_size = max(sizes) if sizes else 14.0
        yield {
            "shape": shape,
            "text": text_str,
            "font_size": font_size,
            "x": _emu_to_in(shape.left),
            "y": _emu_to_in(shape.top),
            "w": _emu_to_in(shape.width),
            "h": _emu_to_in(shape.height),
        }


def _estimate_text_height_pt(
    text_str: str, font_size_pt: float, width_in: float
) -> float:
    """Rough heuristic: chars-per-inch * width gives chars-per-line."""
    # Account for explicit newlines.
    lines = 0
    chars_per_line = max(1, int(width_in * 8))
    for line in text_str.splitlines() or [text_str]:
        lines += max(1, math.ceil(len(line) / chars_per_line))
    return lines * font_size_pt * 1.3


def _bbox_overlap(a, b) -> bool:
    return not (
        a["x"] + a["w"] <= b["x"]
        or b["x"] + b["w"] <= a["x"]
        or a["y"] + a["h"] <= b["y"]
        or b["y"] + b["h"] <= a["y"]
    )


def validate_presentation(prs: Presentation, spec: dict[str, Any]) -> ValidationReport:
    report = ValidationReport()
    meta = spec.get("meta", {}) or {}
    declared = meta.get("total_slides")
    actual = len(prs.slides)
    if declared is not None and declared != actual:
        report.fail(
            f"Slide count mismatch: spec declares meta.total_slides={declared}, "
            f"built {actual}."
        )

    for idx, slide in enumerate(prs.slides, start=1):
        boxes = list(_textbox_iter(slide))
        # Overflow check
        for box in boxes:
            est_pt = _estimate_text_height_pt(box["text"], box["font_size"], box["w"])
            available_pt = box["h"] * 72.0  # 72pt per inch
            if est_pt > available_pt + 1.0:
                snippet = box["text"][:48].replace("\n", " ")
                report.warn(
                    f"Slide {idx}: textbox overflow ({est_pt:.0f}pt est > "
                    f"{available_pt:.0f}pt avail) — '{snippet}'"
                )
        # Overlap check
        for i in range(len(boxes)):
            for j in range(i + 1, len(boxes)):
                if _bbox_overlap(boxes[i], boxes[j]):
                    a = boxes[i]["text"][:24].replace("\n", " ")
                    b = boxes[j]["text"][:24].replace("\n", " ")
                    report.warn(f"Slide {idx}: textbox overlap — '{a}' and '{b}'")
    return report


# ══════════════════════════════════════════════════════════════════════
# PDF EXPORT
# ══════════════════════════════════════════════════════════════════════


def pick_pdf_engine() -> str | None:
    if shutil.which("soffice"):
        return "libreoffice"
    if platform.system() == "Darwin" and os.path.exists("/Applications/Keynote.app"):
        return "keynote"
    return None


def export_pdf_libreoffice(pptx_path: Path, pdf_path: Path) -> None:
    outdir = pdf_path.parent
    outdir.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        [
            "soffice",
            "--headless",
            "--convert-to",
            "pdf",
            "--outdir",
            str(outdir),
            str(pptx_path),
        ],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"libreoffice export failed: {result.stderr or result.stdout}"
        )
    # LibreOffice writes <basename>.pdf next to outdir; rename if needed.
    produced = outdir / (pptx_path.stem + ".pdf")
    if produced != pdf_path:
        if pdf_path.exists():
            pdf_path.unlink()
        produced.rename(pdf_path)


KEYNOTE_APPLESCRIPT = """
with timeout of 900 seconds
    tell application "Keynote"
        activate
        delay 5
        try
            close every document saving no
        end try
        delay 2
        open POSIX file "{pptx}"
        delay 14
        export front document to POSIX file "{pdf}" as PDF
        delay 4
        close front document saving no
    end tell
end timeout
"""


def export_pdf_keynote(pptx_path: Path, pdf_path: Path) -> None:
    pdf_path.parent.mkdir(parents=True, exist_ok=True)
    if pdf_path.exists():
        pdf_path.unlink()
    # Pre-launch Keynote — without this, AppleScript errors -600.
    subprocess.run(["open", "-a", "Keynote"], check=False)
    last_err: str | None = None
    for attempt in range(1, 3):
        script = KEYNOTE_APPLESCRIPT.format(
            pptx=str(pptx_path.resolve()),
            pdf=str(pdf_path.resolve()),
        )
        result = subprocess.run(
            ["osascript", "-e", script],
            capture_output=True,
            text=True,
        )
        if result.returncode == 0 and pdf_path.exists():
            return
        last_err = result.stderr or result.stdout
        # On retry, give Keynote a beat to recover.
        subprocess.run(["open", "-a", "Keynote"], check=False)
    raise RuntimeError(f"Keynote PDF export failed after 2 attempts: {last_err}")


def export_pdf(pptx_path: Path, pdf_path: Path) -> str:
    engine = pick_pdf_engine()
    if engine is None:
        raise RuntimeError(
            "No PDF engine found. Install LibreOffice "
            "(`brew install --cask libreoffice`) or run on macOS with Keynote."
        )
    if engine == "libreoffice":
        export_pdf_libreoffice(pptx_path, pdf_path)
    else:
        export_pdf_keynote(pptx_path, pdf_path)
    return engine


# ══════════════════════════════════════════════════════════════════════
# PREVIEW
# ══════════════════════════════════════════════════════════════════════


def render_previews(pdf_path: Path, basename: str) -> list[Path]:
    import fitz

    out_dir = Path("/tmp/deck-preview")
    out_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(pdf_path)
    paths: list[Path] = []
    for i in range(len(doc)):
        png_path = out_dir / f"{basename}_slide_{i + 1:02d}.png"
        pix = doc[i].get_pixmap(dpi=110)
        pix.save(str(png_path))
        paths.append(png_path)
    doc.close()
    return paths


# ══════════════════════════════════════════════════════════════════════
# CLI
# ══════════════════════════════════════════════════════════════════════


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(
        prog="build_deck.py",
        description=(
            "Build a 16:9 PPTX deck from a YAML spec using the "
            "opportunity-finder design system. Optionally export PDF and "
            "render PNG previews."
        ),
    )
    p.add_argument(
        "--spec", required=True, type=Path, help="Path to the YAML deck spec."
    )
    p.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output PPTX path (default: <spec>.pptx beside spec).",
    )
    p.add_argument(
        "--pdf",
        action="store_true",
        help="Also export PDF using the best available engine.",
    )
    p.add_argument(
        "--validate",
        action="store_true",
        help="Run post-build validation (slide count, overflow, overlap).",
    )
    p.add_argument(
        "--preview",
        action="store_true",
        help="Render PNG previews to /tmp/deck-preview/ (requires --pdf).",
    )
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    spec_path: Path = args.spec
    if not spec_path.exists():
        print(f"spec not found: {spec_path}", file=sys.stderr)
        return 2
    spec = load_spec(spec_path)

    out_path: Path = args.output or spec_path.with_suffix(".pptx")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    prs = build_presentation(spec)
    prs.save(out_path)
    print(f"PPTX  {out_path}")

    exit_code = 0
    if args.validate:
        report = validate_presentation(prs, spec)
        rc = report.summarize()
        if rc != 0:
            exit_code = rc

    pdf_path: Path | None = None
    engine_used: str | None = None
    if args.pdf or args.preview:
        pdf_path = out_path.with_suffix(".pdf")
        engine_used = export_pdf(out_path, pdf_path)
        print(f"PDF   {pdf_path}  (engine: {engine_used})")

    if args.preview:
        if pdf_path is None:
            print(
                "--preview requires --pdf or implies it; nothing to render.",
                file=sys.stderr,
            )
            return max(exit_code, 2)
        previews = render_previews(pdf_path, out_path.stem)
        for p in previews:
            print(f"PNG   {p}")

    return exit_code


if __name__ == "__main__":
    sys.exit(main())

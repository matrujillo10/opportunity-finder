#!/usr/bin/env node

/**
 * merge-opportunities.mjs — Merge one opportunity into another.
 *
 * Usage:
 *   node scripts/merge-opportunities.mjs <source-num> <target-num> [--dry-run] [--note "..."]
 *
 * Behavior:
 *   - Resolves the two opportunity folders by 3-digit zero-padded prefix.
 *   - Refuses to re-merge if a `.merged` sentinel already exists in the source.
 *   - Appends an Evidence-log row + Validation-log bullet to the TARGET's
 *     opportunity.md describing the inbound merge.
 *   - Rewrites the SOURCE's Verdict line to "Merged into opportunity {target-num}"
 *     and appends a Validation-log bullet pointing at the target folder.
 *   - Drops a `.merged` YAML sentinel inside the source folder so the operation
 *     is idempotent on re-run.
 *
 * Flags:
 *   --dry-run   print a unified-diff-style preview and write nothing
 *   --note "X"  custom note used in both validation-log bullets
 *   --help      show usage
 *
 * Exit codes:
 *   0 success
 *   1 idempotency violation, missing folder, malformed opportunity.md
 *   2 bad CLI arguments
 *
 * Invoked by Claude when the user runs /opportunity-finder merge {src} {tgt}
 * or says "merge opportunity X into Y" in natural language. Users never run
 * this directly.
 */

import { readFile, writeFile, readdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';

const REPO_ROOT = process.cwd();
const OPP_DIR = path.join(REPO_ROOT, 'opportunities');
const TODAY = new Date().toISOString().slice(0, 10);

const HELP = `merge-opportunities.mjs — fold one opportunity into another

Usage:
  node scripts/merge-opportunities.mjs <source-num> <target-num> [--dry-run] [--note "..."]

Arguments:
  <source-num>   3-digit (or shorter, will be zero-padded) opportunity number to merge FROM
  <target-num>   3-digit (or shorter, will be zero-padded) opportunity number to merge INTO

Flags:
  --dry-run      Show a unified-diff-style preview without writing anything
  --note "..."   Custom note used in both validation-log bullets
                 (default: "See ../{source-folder}/ for historical research.")
  --help, -h     Show this message

Exit codes:
  0  success
  1  source already merged, folder not found, or opportunity.md malformed
  2  bad CLI arguments

Examples:
  node scripts/merge-opportunities.mjs 2 3
  node scripts/merge-opportunities.mjs 002 003 --dry-run
  node scripts/merge-opportunities.mjs 2 3 --note "Symptom of broader gap captured by 003."
`;

function die(msg, code = 1) {
  process.stderr.write(`merge-opportunities: ${msg}\n`);
  process.exit(code);
}

function pad3(n) {
  const digits = String(n).replace(/^0+/, '') || '0';
  if (!/^\d+$/.test(digits)) return null;
  return digits.padStart(3, '0');
}

function parseArgs(argv) {
  const args = { positional: [], dryRun: false, note: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a === '--note') {
      const next = argv[i + 1];
      if (next === undefined) {
        die('--note requires a value', 2);
      }
      args.note = next;
      i++;
    } else if (a.startsWith('--note=')) {
      args.note = a.slice('--note='.length);
    } else if (a.startsWith('--')) {
      die(`unknown flag: ${a}`, 2);
    } else {
      args.positional.push(a);
    }
  }
  return args;
}

async function findOpportunityFolder(num3) {
  let entries;
  try {
    entries = await readdir(OPP_DIR);
  } catch (err) {
    die(`cannot read opportunities/: ${err.message}`);
  }
  const matches = [];
  for (const entry of entries) {
    if (entry.startsWith(`${num3}-`)) {
      const full = path.join(OPP_DIR, entry);
      try {
        const s = await stat(full);
        if (s.isDirectory()) matches.push(entry);
      } catch {
        // ignore
      }
    }
  }
  if (matches.length === 0) {
    die(`no opportunity folder found for number ${num3} (looked in ${OPP_DIR})`);
  }
  if (matches.length > 1) {
    die(`multiple folders matched ${num3}-*: ${matches.join(', ')}`);
  }
  return matches[0];
}

function extractSlug(folder, num3) {
  // folder shape: {num3}-{slug}-{YYYY-MM-DD}
  const rest = folder.slice(num3.length + 1); // drop "NNN-"
  const m = rest.match(/^(.*)-(\d{4}-\d{2}-\d{2})$/);
  if (!m) return rest;
  return m[1];
}

/**
 * Append a row to the Evidence log table inside the target file content.
 * The Evidence log is `## 6. Evidence log` with a markdown table.
 * We insert the new row immediately after the last existing data row,
 * preserving any trailing blank lines / whitespace before the next section.
 */
function appendEvidenceRow(content, newRow) {
  const headerRe = /^## 6\. Evidence log\s*$/m;
  const headerMatch = content.match(headerRe);
  if (!headerMatch) {
    throw new Error('target opportunity.md is missing "## 6. Evidence log"');
  }
  const headerStart = headerMatch.index;
  const afterHeader = headerStart + headerMatch[0].length;

  // Find the next "## " heading after the Evidence log header
  const tail = content.slice(afterHeader);
  const nextHeadingRe = /^## /m;
  const nextHeadingMatch = tail.match(nextHeadingRe);
  const sectionEndRel = nextHeadingMatch ? nextHeadingMatch.index : tail.length;
  const sectionBody = tail.slice(0, sectionEndRel);

  // Walk lines from the bottom of the section body up to find the last
  // non-blank line. That should be the last table row.
  const lines = sectionBody.split('\n');
  let lastRowIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (line.trimStart().startsWith('|')) {
      lastRowIdx = i;
    }
    break;
  }
  if (lastRowIdx === -1) {
    throw new Error('target Evidence log table has no rows to anchor against');
  }

  const newLines = lines.slice();
  newLines.splice(lastRowIdx + 1, 0, newRow);
  const newSectionBody = newLines.join('\n');

  return (
    content.slice(0, afterHeader) +
    newSectionBody +
    tail.slice(sectionEndRel)
  );
}

/**
 * Append a bullet to the `## Validation log` section.
 * The validation log is the final section in both example files; we append
 * the bullet at the end of the section, before any next `## ` heading
 * (there usually isn't one).
 */
function appendValidationBullet(content, bullet) {
  const headerRe = /^## Validation log\s*$/m;
  const headerMatch = content.match(headerRe);
  if (!headerMatch) {
    throw new Error('opportunity.md is missing "## Validation log"');
  }
  const headerStart = headerMatch.index;
  const afterHeader = headerStart + headerMatch[0].length;

  const tail = content.slice(afterHeader);
  const nextHeadingRe = /^## /m;
  const nextHeadingMatch = tail.match(nextHeadingRe);
  const sectionEndRel = nextHeadingMatch ? nextHeadingMatch.index : tail.length;
  const sectionBody = tail.slice(0, sectionEndRel);

  // Strip trailing whitespace/newlines from section body, then append bullet
  // and re-add a single trailing newline (or two if the file ended that way).
  const trimmed = sectionBody.replace(/\s+$/, '');
  const trailingWhitespace = sectionBody.slice(trimmed.length);
  const newSectionBody = `${trimmed}\n${bullet}${trailingWhitespace || '\n'}`;

  return (
    content.slice(0, afterHeader) +
    newSectionBody +
    tail.slice(sectionEndRel)
  );
}

/**
 * Replace the value after `**Verdict:**` on the verdict line with the new
 * verdict, preserving the rest of the file verbatim.
 */
function replaceVerdict(content, newVerdict) {
  const re = /^\*\*Verdict:\*\*[^\n]*$/m;
  if (!re.test(content)) {
    throw new Error('source opportunity.md is missing a "**Verdict:**" line');
  }
  return content.replace(re, `**Verdict:** ${newVerdict}`);
}

/**
 * Minimal unified-diff-ish preview between two strings. Not byte-perfect
 * with `diff -u`, but good enough to eyeball what changed.
 */
function unifiedDiff(label, before, after) {
  if (before === after) return `--- ${label}\n+++ ${label}\n(no changes)\n`;
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');

  // Find the longest common prefix and suffix of unchanged lines
  let prefix = 0;
  const maxPrefix = Math.min(beforeLines.length, afterLines.length);
  while (
    prefix < maxPrefix &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  const maxSuffix = Math.min(
    beforeLines.length - prefix,
    afterLines.length - prefix
  );
  while (
    suffix < maxSuffix &&
    beforeLines[beforeLines.length - 1 - suffix] ===
      afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const beforeChunk = beforeLines.slice(prefix, beforeLines.length - suffix);
  const afterChunk = afterLines.slice(prefix, afterLines.length - suffix);

  const ctx = 2;
  const ctxBefore = beforeLines.slice(Math.max(0, prefix - ctx), prefix);
  const ctxAfter = beforeLines.slice(
    beforeLines.length - suffix,
    Math.min(beforeLines.length, beforeLines.length - suffix + ctx)
  );

  const hunkOldStart = Math.max(1, prefix - ctx + 1);
  const hunkOldLen = ctxBefore.length + beforeChunk.length + ctxAfter.length;
  const hunkNewStart = hunkOldStart;
  const hunkNewLen = ctxBefore.length + afterChunk.length + ctxAfter.length;

  const out = [];
  out.push(`--- a/${label}`);
  out.push(`+++ b/${label}`);
  out.push(
    `@@ -${hunkOldStart},${hunkOldLen} +${hunkNewStart},${hunkNewLen} @@`
  );
  for (const l of ctxBefore) out.push(` ${l}`);
  for (const l of beforeChunk) out.push(`-${l}`);
  for (const l of afterChunk) out.push(`+${l}`);
  for (const l of ctxAfter) out.push(` ${l}`);
  return out.join('\n') + '\n';
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }

  if (args.positional.length !== 2) {
    process.stderr.write(HELP);
    die(
      `expected 2 positional args (source-num target-num), got ${args.positional.length}`,
      2
    );
  }

  const srcNum = pad3(args.positional[0]);
  const tgtNum = pad3(args.positional[1]);
  if (!srcNum) die(`source-num must be numeric, got "${args.positional[0]}"`, 2);
  if (!tgtNum) die(`target-num must be numeric, got "${args.positional[1]}"`, 2);
  if (srcNum === tgtNum) die(`source and target are the same (${srcNum})`, 2);

  const srcFolder = await findOpportunityFolder(srcNum);
  const tgtFolder = await findOpportunityFolder(tgtNum);

  const srcSlug = extractSlug(srcFolder, srcNum);
  const tgtSlug = extractSlug(tgtFolder, tgtNum);

  const srcDir = path.join(OPP_DIR, srcFolder);
  const tgtDir = path.join(OPP_DIR, tgtFolder);
  const srcMd = path.join(srcDir, 'opportunity.md');
  const tgtMd = path.join(tgtDir, 'opportunity.md');
  const sentinelPath = path.join(srcDir, '.merged');

  // Idempotency check
  if (existsSync(sentinelPath)) {
    let info = '';
    try {
      info = await readFile(sentinelPath, 'utf-8');
    } catch {
      // ignore
    }
    process.stderr.write(
      `merge-opportunities: source opportunity ${srcNum} is already merged.\n`
    );
    if (info.trim()) {
      process.stderr.write(`existing sentinel (${sentinelPath}):\n${info}\n`);
    }
    process.exit(1);
  }

  // Existence checks
  if (!existsSync(srcMd)) die(`source opportunity.md not found: ${srcMd}`);
  if (!existsSync(tgtMd)) die(`target opportunity.md not found: ${tgtMd}`);

  const srcBefore = await readFile(srcMd, 'utf-8');
  const tgtBefore = await readFile(tgtMd, 'utf-8');

  const note =
    args.note ?? `See ../${srcFolder}/ for historical research.`;

  // Build the changes
  const evidenceRow = `| ${TODAY} | merged from ${srcNum} | see ../${srcFolder}/research.md | evidence carried forward from merged opportunity |`;
  const tgtValidationBullet = `- ${TODAY} — opportunity ${srcNum} (${srcSlug}) merged into this opportunity. ${note}`;
  const srcValidationBullet = `- ${TODAY} — **MERGED INTO OPPORTUNITY ${tgtNum}.** ${note} Folder retained as pre-validation evidence; see ../${tgtFolder}/.`;
  const newSrcVerdict = `Merged into opportunity ${tgtNum}`;

  let tgtAfter;
  let srcAfter;
  try {
    tgtAfter = appendEvidenceRow(tgtBefore, evidenceRow);
    tgtAfter = appendValidationBullet(tgtAfter, tgtValidationBullet);

    srcAfter = replaceVerdict(srcBefore, newSrcVerdict);
    srcAfter = appendValidationBullet(srcAfter, srcValidationBullet);
  } catch (err) {
    die(err.message);
  }

  const sentinelBody =
    `merged_into: ${tgtFolder}\n` +
    `merged_into_num: ${tgtNum}\n` +
    `merged_date: ${TODAY}\n` +
    `merged_note: ${JSON.stringify(note)}\n`;

  if (args.dryRun) {
    process.stdout.write(
      `[dry-run] merge ${srcNum} (${srcSlug}) → ${tgtNum} (${tgtSlug})\n`
    );
    process.stdout.write(`[dry-run] today: ${TODAY}\n`);
    process.stdout.write(`[dry-run] note:  ${note}\n\n`);
    process.stdout.write(
      unifiedDiff(`opportunities/${tgtFolder}/opportunity.md`, tgtBefore, tgtAfter)
    );
    process.stdout.write('\n');
    process.stdout.write(
      unifiedDiff(`opportunities/${srcFolder}/opportunity.md`, srcBefore, srcAfter)
    );
    process.stdout.write('\n');
    process.stdout.write(
      `[dry-run] would create sentinel: opportunities/${srcFolder}/.merged\n`
    );
    process.stdout.write(`[dry-run] sentinel contents:\n${sentinelBody}\n`);
    process.stdout.write('[dry-run] no files written.\n');
    process.exit(0);
  }

  // Write for real
  await writeFile(tgtMd, tgtAfter, 'utf-8');
  await writeFile(srcMd, srcAfter, 'utf-8');
  await writeFile(sentinelPath, sentinelBody, 'utf-8');

  process.stdout.write(
    `merged opportunity ${srcNum} (${srcSlug}) → ${tgtNum} (${tgtSlug})\n`
  );
  process.stdout.write(`  modified: opportunities/${tgtFolder}/opportunity.md\n`);
  process.stdout.write(`  modified: opportunities/${srcFolder}/opportunity.md\n`);
  process.stdout.write(`  created : opportunities/${srcFolder}/.merged\n`);
  process.stdout.write(
    `→ Run /opportunity-finder opportunity to verify the status table\n`
  );
}

main().catch((err) => {
  die(err.stack || err.message);
});

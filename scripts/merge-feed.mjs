#!/usr/bin/env node

/**
 * merge-feed.mjs — Shared library for all scanners + CLI validator.
 *
 * As a library:
 *   import { loadKeywords, prefilter, loadSeenIds, appendItems, SCAN_HISTORY_PATH } from './merge-feed.mjs';
 *
 * As a CLI:
 *   node scripts/merge-feed.mjs --validate   # parse feed.md, print summary, exit 0/1
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';

export const KEYWORDS_PATH = 'config/keywords.yml';
export const FEED_PATH = 'data/feed.md';
export const SCAN_HISTORY_PATH = 'data/scan-history.tsv';

// ── Keyword pre-filter ──────────────────────────────────────────────

let KEYWORDS_CACHE = null;

export function loadKeywords() {
  if (KEYWORDS_CACHE) return KEYWORDS_CACHE;
  if (!existsSync(KEYWORDS_PATH)) {
    throw new Error(
      `${KEYWORDS_PATH} not found. Copy config/keywords.example.yml → config/keywords.yml.`
    );
  }
  const raw = yaml.load(readFileSync(KEYWORDS_PATH, 'utf-8')) || {};
  const signals = (raw.signals || []).map(s => new RegExp(s, 'i'));
  const noise = (raw.noise || []).map(s => new RegExp(s, 'i'));
  KEYWORDS_CACHE = { signals, noise };
  return KEYWORDS_CACHE;
}

/**
 * Test text against signals/noise regexes.
 * @returns {{admit: boolean, matched: string[], reason: string}}
 */
export function prefilter(text) {
  const { signals, noise } = loadKeywords();
  const t = text || '';

  const noiseHit = noise.find(r => r.test(t));
  if (noiseHit) {
    return { admit: false, matched: [], reason: `noise:${noiseHit.source}` };
  }

  const matched = signals
    .filter(r => r.test(t))
    .map(r => r.source);

  if (matched.length === 0) {
    return { admit: false, matched: [], reason: 'no_signal' };
  }

  return { admit: true, matched, reason: 'admit' };
}

// ── Dedup ───────────────────────────────────────────────────────────

export function loadSeenIds() {
  const seen = new Set();
  if (!existsSync(SCAN_HISTORY_PATH)) return seen;
  const lines = readFileSync(SCAN_HISTORY_PATH, 'utf-8').split('\n');
  for (const line of lines.slice(1)) {
    const id = line.split('\t')[0];
    if (id) seen.add(id);
  }
  return seen;
}

function ensureScanHistory() {
  if (!existsSync(SCAN_HISTORY_PATH)) {
    writeFileSync(
      SCAN_HISTORY_PATH,
      'source_id\tfirst_seen\tsource\turl\ttitle_or_excerpt\tstatus\n',
      'utf-8'
    );
  }
}

function ensureFeed() {
  if (!existsSync(FEED_PATH)) {
    writeFileSync(FEED_PATH, '# Opportunity Feed\n\n', 'utf-8');
  }
}

// ── Append items to feed + history ──────────────────────────────────

/**
 * Append admitted items to feed.md and record all items (admitted + skipped)
 * in scan-history.tsv for dedup.
 *
 * Each item shape:
 *   { id, source, sub?, url, title, author, score, excerpt, matched, fetched }
 * Where `id` is unique and prefixed: "reddit:t3_abc", "hn:12345", "web:{sha1}".
 *
 * @param {Array} items      items that passed prefilter
 * @param {Array} skipped    items rejected (for history only; optional)
 * @param {object} meta      { source: "reddit"|"hn"|"web", date: "YYYY-MM-DD" }
 */
export function appendItems(items, skipped, meta) {
  ensureFeed();
  ensureScanHistory();

  const date = meta.date;
  const source = meta.source;

  // 1. Write feed section
  if (items.length > 0) {
    const section = [`## ${date} ${source}`, ''];
    for (const it of items) {
      section.push(`### ${escapeHeading(it.title || '(no title)')}`);
      section.push(`- **id:** ${it.id}`);
      section.push(`- **url:** ${it.url}`);
      if (it.sub) section.push(`- **sub:** r/${it.sub}`);
      if (it.author) section.push(`- **author:** ${it.author}`);
      if (it.score != null) section.push(`- **score:** ${it.score}`);
      section.push(`- **fetched:** ${it.fetched || new Date().toISOString()}`);
      if (it.matched && it.matched.length) {
        section.push(`- **matched:** ${JSON.stringify(it.matched)}`);
      }
      section.push('');
      if (it.excerpt) {
        const quote = truncate(it.excerpt, 800)
          .split('\n')
          .map(line => `> ${line}`)
          .join('\n');
        section.push(quote);
        section.push('');
      }
    }
    appendFileSync(FEED_PATH, '\n' + section.join('\n'), 'utf-8');
  }

  // 2. Append to history
  const rows = [];
  for (const it of items) {
    rows.push([
      it.id,
      date,
      source,
      it.url,
      tsvCell(it.title || '').slice(0, 120),
      'added',
    ].join('\t'));
  }
  for (const it of skipped || []) {
    rows.push([
      it.id,
      date,
      source,
      it.url || '',
      tsvCell(it.title || '').slice(0, 120),
      it.reason === 'dup' ? 'skipped_dup' : 'skipped_noise',
    ].join('\t'));
  }
  if (rows.length > 0) {
    appendFileSync(SCAN_HISTORY_PATH, rows.join('\n') + '\n', 'utf-8');
  }
}

function escapeHeading(s) {
  return s.replace(/\r?\n/g, ' ').trim();
}

function tsvCell(s) {
  return String(s).replace(/[\t\r\n]/g, ' ').trim();
}

function truncate(s, n) {
  return s.length <= n ? s : s.slice(0, n) + '…';
}

// ── CLI: --validate ─────────────────────────────────────────────────

function cliValidate() {
  const problems = [];

  if (!existsSync(FEED_PATH)) {
    problems.push(`${FEED_PATH} missing`);
  } else {
    const text = readFileSync(FEED_PATH, 'utf-8');
    const sectionCount = (text.match(/^## \d{4}-\d{2}-\d{2} /gm) || []).length;
    const itemCount = (text.match(/^### /gm) || []).length;
    console.log(`feed.md: ${sectionCount} scan section(s), ${itemCount} item(s)`);
  }

  if (!existsSync(SCAN_HISTORY_PATH)) {
    problems.push(`${SCAN_HISTORY_PATH} missing`);
  } else {
    const lines = readFileSync(SCAN_HISTORY_PATH, 'utf-8').split('\n').filter(Boolean);
    const header = lines[0] || '';
    const expected = 'source_id\tfirst_seen\tsource\turl\ttitle_or_excerpt\tstatus';
    if (header !== expected) {
      problems.push(`scan-history.tsv header mismatch:\n  got:    ${header}\n  wanted: ${expected}`);
    }
    console.log(`scan-history.tsv: ${lines.length - 1} row(s)`);
  }

  if (existsSync(KEYWORDS_PATH)) {
    try {
      loadKeywords();
      const { signals, noise } = KEYWORDS_CACHE;
      console.log(`keywords.yml: ${signals.length} signal(s), ${noise.length} noise regex(es)`);
    } catch (err) {
      problems.push(`keywords.yml load failed: ${err.message}`);
    }
  } else {
    problems.push(`${KEYWORDS_PATH} missing`);
  }

  if (problems.length > 0) {
    console.error('\nProblems:');
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }

  console.log('\nOK');
}

// CLI entry point (only runs when executed directly, not when imported)
const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--validate')) {
    cliValidate();
  } else {
    console.log('Usage: node scripts/merge-feed.mjs --validate');
    process.exit(2);
  }
}

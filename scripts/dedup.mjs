#!/usr/bin/env node

/**
 * dedup.mjs — Verify + optionally repair data/scan-history.tsv against feed.md.
 *
 * Reports:
 *  - duplicates: same source_id appears twice in history
 *  - orphans:    id in feed.md but missing from history
 *  - ghosts:     id in history with status=added but missing from feed.md
 *
 * Usage:
 *   node scripts/dedup.mjs          # report only
 *   node scripts/dedup.mjs --fix    # rewrite scan-history.tsv to remove duplicates
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';

const FEED_PATH = 'data/feed.md';
const HISTORY_PATH = 'data/scan-history.tsv';
const HEADER = 'source_id\tfirst_seen\tsource\turl\ttitle_or_excerpt\tstatus';

function parseFeedIds() {
  if (!existsSync(FEED_PATH)) return new Set();
  const text = readFileSync(FEED_PATH, 'utf-8');
  const ids = new Set();
  for (const m of text.matchAll(/^- \*\*id:\*\*\s+([^\s]+)/gm)) {
    ids.add(m[1]);
  }
  return ids;
}

function parseHistory() {
  if (!existsSync(HISTORY_PATH)) return { rows: [], header: HEADER };
  const lines = readFileSync(HISTORY_PATH, 'utf-8').split('\n');
  const header = lines[0] || HEADER;
  const rows = lines
    .slice(1)
    .filter(Boolean)
    .map(line => {
      const [source_id, first_seen, source, url, title_or_excerpt, status] = line.split('\t');
      return { source_id, first_seen, source, url, title_or_excerpt, status, raw: line };
    });
  return { rows, header };
}

function main() {
  const fix = process.argv.slice(2).includes('--fix');

  const feedIds = parseFeedIds();
  const { rows, header } = parseHistory();

  const byId = new Map();
  const duplicates = [];
  for (const r of rows) {
    if (!r.source_id) continue;
    if (byId.has(r.source_id)) {
      duplicates.push(r);
    } else {
      byId.set(r.source_id, r);
    }
  }

  const orphans = [];
  for (const id of feedIds) {
    if (!byId.has(id)) orphans.push(id);
  }

  const ghosts = [];
  for (const r of byId.values()) {
    if (r.status === 'added' && !feedIds.has(r.source_id)) {
      ghosts.push(r.source_id);
    }
  }

  console.log(`${'━'.repeat(45)}`);
  console.log('Dedup report');
  console.log(`${'━'.repeat(45)}`);
  console.log(`feed.md ids:            ${feedIds.size}`);
  console.log(`history rows:           ${rows.length}`);
  console.log(`unique history ids:     ${byId.size}`);
  console.log(`duplicates in history:  ${duplicates.length}`);
  console.log(`orphans (feed w/o hist): ${orphans.length}`);
  console.log(`ghosts  (hist w/o feed): ${ghosts.length}`);

  if (duplicates.length > 0) {
    console.log('\nDuplicates:');
    for (const d of duplicates.slice(0, 20)) console.log(`  × ${d.source_id}`);
  }
  if (orphans.length > 0) {
    console.log('\nOrphans (first 20):');
    for (const id of orphans.slice(0, 20)) console.log(`  ! ${id}`);
  }
  if (ghosts.length > 0) {
    console.log('\nGhosts (first 20):');
    for (const id of ghosts.slice(0, 20)) console.log(`  ? ${id}`);
  }

  if (fix) {
    const uniqueRows = [...byId.values()];
    const out = [header, ...uniqueRows.map(r => r.raw)].join('\n') + '\n';
    writeFileSync(HISTORY_PATH, out, 'utf-8');
    console.log(`\nRewrote ${HISTORY_PATH}: ${rows.length} → ${uniqueRows.length} rows`);
  } else if (duplicates.length > 0) {
    console.log('\nRun with --fix to rewrite the history TSV.');
  }

  const hasIssues = duplicates.length > 0 || orphans.length > 0;
  process.exit(hasIssues && !fix ? 1 : 0);
}

main();

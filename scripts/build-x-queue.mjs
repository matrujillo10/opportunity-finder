#!/usr/bin/env node

/**
 * build-x-queue.mjs — Materialize X handles + searches into data/x-queue.md.
 *
 * Scripts never fetch X. They only maintain this queue. Claude consumes it
 * during the interactive `scan` mode via WebFetch, marks items `[x] {date}`,
 * and extracts pain posts into data/feed.md.
 *
 * This script is idempotent: items already present are preserved, processed
 * items (marked `[x]`) are re-added only after 7 days.
 *
 * Usage:
 *   node scripts/build-x-queue.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';

const SOURCES_PATH = 'config/sources.yml';
const X_QUEUE_PATH = 'data/x-queue.md';
const RE_EXPIRE_DAYS = 7;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

// Parse existing queue lines into a map keyed by URL.
function parseExisting(text) {
  const entries = new Map();
  const lineRe = /^- \[( |x)\] (https?:\/\/\S+)(?:\s+\(added (\d{4}-\d{2}-\d{2})(?:, processed (\d{4}-\d{2}-\d{2}))?\))?/;
  for (const line of text.split('\n')) {
    const m = line.match(lineRe);
    if (!m) continue;
    entries.set(m[2], {
      processed: m[1] === 'x',
      added: m[3] || today(),
      processedDate: m[4] || null,
    });
  }
  return entries;
}

function render(section, items) {
  if (items.length === 0) return `## ${section}\n`;
  const lines = items.map(it => {
    const box = it.entry.processed ? 'x' : ' ';
    const meta = it.entry.processedDate
      ? `(added ${it.entry.added}, processed ${it.entry.processedDate})`
      : `(added ${it.entry.added})`;
    return `- [${box}] ${it.url} ${meta}`;
  });
  return `## ${section}\n${lines.join('\n')}\n`;
}

function main() {
  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const x = config.x || {};
  const handles = (x.handles || []).filter(h => h.enabled !== false);
  const searches = (x.searches || []).filter(s => s.enabled !== false);

  const existingText = existsSync(X_QUEUE_PATH) ? readFileSync(X_QUEUE_PATH, 'utf-8') : '';
  const existing = parseExisting(existingText);
  const todayStr = today();

  function fold(list) {
    const out = [];
    for (const item of list) {
      const prior = existing.get(item.url);
      if (!prior) {
        out.push({ url: item.url, entry: { processed: false, added: todayStr, processedDate: null } });
        continue;
      }
      if (prior.processed && prior.processedDate) {
        // Re-add if expired
        const age = daysBetween(prior.processedDate, todayStr);
        if (age >= RE_EXPIRE_DAYS) {
          out.push({ url: item.url, entry: { processed: false, added: todayStr, processedDate: null } });
        } else {
          out.push({ url: item.url, entry: prior });
        }
      } else {
        out.push({ url: item.url, entry: prior });
      }
    }
    return out;
  }

  const foldedHandles = fold(handles);
  const foldedSearches = fold(searches);

  const header = [
    '# X Queue',
    '',
    '<!--',
    'Filled by build-x-queue.mjs from sources.yml.',
    'Consumed by `scan` mode: Claude WebFetches each unchecked item, extracts',
    'pain posts into data/feed.md, and marks the queue line `[x] {date}`.',
    `Re-added ${RE_EXPIRE_DAYS} days after last processing.`,
    '-->',
    '',
  ].join('\n');

  const body = render('Handles', foldedHandles) + '\n' + render('Searches', foldedSearches);
  writeFileSync(X_QUEUE_PATH, header + body, 'utf-8');

  const pendingH = foldedHandles.filter(h => !h.entry.processed).length;
  const pendingS = foldedSearches.filter(s => !s.entry.processed).length;

  console.log(`X queue built: ${X_QUEUE_PATH}`);
  console.log(`  Handles:  ${foldedHandles.length} total, ${pendingH} pending`);
  console.log(`  Searches: ${foldedSearches.length} total, ${pendingS} pending`);
  console.log('\n→ Open Claude Code in this dir and run `/opportunity-finder scan` to process the queue.');
}

main();

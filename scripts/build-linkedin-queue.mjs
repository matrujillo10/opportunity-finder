#!/usr/bin/env node

/**
 * build-linkedin-queue.mjs — Materialize LinkedIn profiles/companies/searches
 * into data/linkedin-queue.md.
 *
 * Scripts never fetch LinkedIn (it blocks almost everything that isn't a
 * logged-in browser). This script only maintains the queue. Claude consumes
 * it during `scan` mode via WebFetch, extracts signal into data/feed.md, and
 * marks items `[x] {date}` or `[!] {date}` (blocked).
 *
 * Idempotent. Processed items re-appear 14 days after last processing;
 * blocked items re-appear after 3 days (in case LinkedIn's behavior changes).
 *
 * Usage:
 *   node scripts/build-linkedin-queue.mjs
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';

const SOURCES_PATH = 'config/sources.yml';
const QUEUE_PATH = 'data/linkedin-queue.md';
const PROCESSED_RE_EXPIRE_DAYS = 14;
const BLOCKED_RE_EXPIRE_DAYS = 3;

function today() {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

// Queue line format:
//   - [ ] https://... (added YYYY-MM-DD)
//   - [x] https://... (added YYYY-MM-DD, processed YYYY-MM-DD)
//   - [!] https://... (added YYYY-MM-DD, blocked YYYY-MM-DD)
function parseExisting(text) {
  const entries = new Map();
  const re = /^- \[( |x|!)\] (https?:\/\/\S+)(?:\s+\(added (\d{4}-\d{2}-\d{2})(?:, (processed|blocked) (\d{4}-\d{2}-\d{2}))?\))?/;
  for (const line of text.split('\n')) {
    const m = line.match(re);
    if (!m) continue;
    const state = m[1] === 'x' ? 'processed' : m[1] === '!' ? 'blocked' : 'pending';
    entries.set(m[2], {
      state,
      added: m[3] || today(),
      endDate: m[5] || null,
    });
  }
  return entries;
}

function render(section, items) {
  if (items.length === 0) return `## ${section}\n`;
  const lines = items.map(it => {
    const e = it.entry;
    let box = ' ';
    if (e.state === 'processed') box = 'x';
    if (e.state === 'blocked') box = '!';
    let meta;
    if (e.state === 'processed' && e.endDate) {
      meta = `(added ${e.added}, processed ${e.endDate})`;
    } else if (e.state === 'blocked' && e.endDate) {
      meta = `(added ${e.added}, blocked ${e.endDate})`;
    } else {
      meta = `(added ${e.added})`;
    }
    return `- [${box}] ${it.url} ${meta}`;
  });
  return `## ${section}\n${lines.join('\n')}\n`;
}

function foldList(incoming, existing, todayStr) {
  const out = [];
  for (const item of incoming) {
    const prior = existing.get(item.url);
    if (!prior) {
      out.push({ url: item.url, entry: { state: 'pending', added: todayStr, endDate: null } });
      continue;
    }
    if (prior.state === 'processed' && prior.endDate) {
      const age = daysBetween(prior.endDate, todayStr);
      if (age >= PROCESSED_RE_EXPIRE_DAYS) {
        out.push({ url: item.url, entry: { state: 'pending', added: todayStr, endDate: null } });
      } else {
        out.push({ url: item.url, entry: prior });
      }
    } else if (prior.state === 'blocked' && prior.endDate) {
      const age = daysBetween(prior.endDate, todayStr);
      if (age >= BLOCKED_RE_EXPIRE_DAYS) {
        out.push({ url: item.url, entry: { state: 'pending', added: todayStr, endDate: null } });
      } else {
        out.push({ url: item.url, entry: prior });
      }
    } else {
      out.push({ url: item.url, entry: prior });
    }
  }
  return out;
}

function main() {
  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const ln = config.linkedin || {};
  const profiles = (ln.profiles  || []).filter(p => p.enabled !== false);
  const companies = (ln.companies || []).filter(c => c.enabled !== false);
  const searches = (ln.searches  || []).filter(s => s.enabled !== false);

  const existingText = existsSync(QUEUE_PATH) ? readFileSync(QUEUE_PATH, 'utf-8') : '';
  const existing = parseExisting(existingText);
  const todayStr = today();

  const foldedProfiles  = foldList(profiles,  existing, todayStr);
  const foldedCompanies = foldList(companies, existing, todayStr);
  const foldedSearches  = foldList(searches,  existing, todayStr);

  const header = [
    '# LinkedIn Queue',
    '',
    '<!--',
    'Filled by build-linkedin-queue.mjs from sources.yml.',
    'Consumed by `scan` mode: Claude WebFetches each unchecked item, extracts',
    'pain/market posts into data/feed.md, and marks the line:',
    '  [x] {date} — processed successfully',
    '  [!] {date} — blocked (LinkedIn served a login wall or empty page)',
    `Processed items re-appear after ${PROCESSED_RE_EXPIRE_DAYS} days;`,
    `blocked items re-appear after ${BLOCKED_RE_EXPIRE_DAYS} days.`,
    '-->',
    '',
  ].join('\n');

  const body =
    render('Profiles',  foldedProfiles) + '\n' +
    render('Companies', foldedCompanies) + '\n' +
    render('Searches',  foldedSearches);

  writeFileSync(QUEUE_PATH, header + body, 'utf-8');

  const pending = (list) => list.filter(it => it.entry.state === 'pending').length;
  const blocked = (list) => list.filter(it => it.entry.state === 'blocked').length;

  console.log(`LinkedIn queue built: ${QUEUE_PATH}`);
  console.log(`  Profiles:  ${foldedProfiles.length} total, ${pending(foldedProfiles)} pending, ${blocked(foldedProfiles)} blocked`);
  console.log(`  Companies: ${foldedCompanies.length} total, ${pending(foldedCompanies)} pending, ${blocked(foldedCompanies)} blocked`);
  console.log(`  Searches:  ${foldedSearches.length} total, ${pending(foldedSearches)} pending, ${blocked(foldedSearches)} blocked`);
  console.log('\n→ Open Claude Code in this dir and run `/opportunity-finder scan` to process the queue.');
  console.log('  (LinkedIn often blocks — expect some `[!]` markers.)');
}

main();

#!/usr/bin/env node

/**
 * scan-reddit.mjs — Reddit scanner (anonymous .json API).
 *
 * Fetches each enabled subreddit (for each configured listing), applies the
 * keyword pre-filter, deduplicates against data/scan-history.tsv, and appends
 * new items to data/feed.md.
 *
 * Usage:
 *   node scripts/scan-reddit.mjs                  # all enabled subs, all listings
 *   node scripts/scan-reddit.mjs --sub SaaS       # one sub only
 *   node scripts/scan-reddit.mjs --dry-run        # preview, no writes
 */

import { readFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import {
  prefilter,
  loadSeenIds,
  appendItems,
} from './merge-feed.mjs';

const SOURCES_PATH = 'config/sources.yml';
const FETCH_TIMEOUT_MS = 15_000;
const CONCURRENCY = 4;

// ── CLI ─────────────────────────────────────────────────────────────

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { dryRun: false, sub: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') out.dryRun = true;
    else if (args[i] === '--sub') out.sub = args[++i];
  }
  return out;
}

// ── Fetch with timeout ──────────────────────────────────────────────

async function fetchJson(url, userAgent) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': userAgent },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function parallelFetch(tasks, limit) {
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const task = tasks[i++];
      await task();
    }
  }
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, worker);
  await Promise.all(workers);
}

// ── Reddit-specific parsing ─────────────────────────────────────────

function buildListingUrl(sub, listing, topWindow, limit) {
  const base = `https://www.reddit.com/r/${sub}/${listing}.json?limit=${limit}`;
  if (listing === 'top') return `${base}&t=${topWindow}`;
  return base;
}

function parseListing(json, sub) {
  const children = json?.data?.children || [];
  return children.map(c => {
    const d = c.data || {};
    const text = [d.title || '', d.selftext || ''].join('\n\n');
    return {
      id: `reddit:${d.name || d.id}`,        // t3_xxx
      source: 'reddit',
      sub,
      url: d.permalink ? `https://www.reddit.com${d.permalink}` : (d.url || ''),
      title: d.title || '',
      author: d.author ? `u/${d.author}` : '',
      score: `${d.score ?? 0} pts / ${d.num_comments ?? 0} comments`,
      excerpt: text,
      fetched: new Date().toISOString(),
    };
  });
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  const { dryRun, sub: subFilter } = parseArgs();

  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const reddit = config.reddit || {};
  const userAgent = reddit.user_agent || 'opportunity-finder/0.1';
  const listings = reddit.listings || ['new'];
  const topWindow = reddit.top_window || 'week';
  const limit = reddit.limit_per_sub || 100;

  const subs = (reddit.subs || [])
    .filter(s => s.enabled !== false)
    .filter(s => !subFilter || s.name.toLowerCase() === subFilter.toLowerCase())
    .map(s => s.name);

  if (subs.length === 0) {
    console.log('No enabled subs to scan.');
    return;
  }

  console.log(`Scanning ${subs.length} sub(s) × ${listings.length} listing(s) = ${subs.length * listings.length} requests`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const seen = loadSeenIds();
  const admitted = [];
  const skipped = [];
  const errors = [];
  let totalFound = 0;

  const tasks = [];
  for (const subName of subs) {
    for (const listing of listings) {
      tasks.push(async () => {
        const url = buildListingUrl(subName, listing, topWindow, limit);
        try {
          const json = await fetchJson(url, userAgent);
          const items = parseListing(json, subName);
          totalFound += items.length;
          for (const it of items) {
            if (!it.id || !it.url) continue;
            if (seen.has(it.id)) {
              skipped.push({ id: it.id, url: it.url, title: it.title, reason: 'dup' });
              continue;
            }
            const { admit, matched } = prefilter(it.excerpt);
            if (!admit) {
              seen.add(it.id);
              skipped.push({ id: it.id, url: it.url, title: it.title, reason: 'noise' });
              continue;
            }
            seen.add(it.id);
            admitted.push({ ...it, matched });
          }
        } catch (err) {
          errors.push({ target: `r/${subName}/${listing}`, error: err.message });
        }
      });
    }
  }

  await parallelFetch(tasks, CONCURRENCY);

  // Write results
  const date = new Date().toISOString().slice(0, 10);
  if (!dryRun) {
    appendItems(admitted, skipped, { source: 'reddit', date });
  }

  // Summary
  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Reddit scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Listings fetched:     ${tasks.length - errors.length}/${tasks.length}`);
  console.log(`Total items found:    ${totalFound}`);
  console.log(`Admitted (prefilter): ${admitted.length}`);
  console.log(`Skipped:              ${skipped.length}`);

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e.target}: ${e.error}`);
  }

  if (admitted.length > 0) {
    console.log('\nAdmitted items:');
    for (const it of admitted.slice(0, 20)) {
      console.log(`  + r/${it.sub}: ${it.title.slice(0, 80)}`);
    }
    if (admitted.length > 20) console.log(`  ... and ${admitted.length - 20} more`);
  }

  if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  else if (admitted.length > 0) console.log('\nResults appended to data/feed.md + data/scan-history.tsv');

  console.log('\n→ Next: node scripts/scan-hn.mjs, then /opportunity-finder triage');
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});

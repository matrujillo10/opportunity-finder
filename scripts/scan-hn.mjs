#!/usr/bin/env node

/**
 * scan-hn.mjs — Hacker News scanner (Algolia public API, no auth).
 *
 * Fetches configured queries, applies the keyword pre-filter,
 * deduplicates, appends new items to data/feed.md.
 *
 * Usage:
 *   node scripts/scan-hn.mjs                               # all enabled queries
 *   node scripts/scan-hn.mjs --query "wish there was"     # ad-hoc query
 *   node scripts/scan-hn.mjs --dry-run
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
const CONCURRENCY = 3;

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { dryRun: false, query: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') out.dryRun = true;
    else if (args[i] === '--query') out.query = args[++i];
  }
  return out;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function parallelFetch(tasks, limit) {
  let i = 0;
  async function worker() {
    while (i < tasks.length) await tasks[i++]();
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker)
  );
}

function buildUrl(query, tags, hitsPerPage) {
  const params = new URLSearchParams({
    query,
    tags,
    hitsPerPage: String(hitsPerPage),
  });
  return `https://hn.algolia.com/api/v1/search?${params}`;
}

function parseHits(json) {
  const hits = json?.hits || [];
  return hits.map(h => {
    const isComment = h._tags?.includes('comment');
    const title = h.title || h.story_title || '(comment)';
    const body = h.story_text || h.comment_text || '';
    const text = [title, body].join('\n\n');
    const url = isComment
      ? `https://news.ycombinator.com/item?id=${h.objectID}`
      : (h.url || `https://news.ycombinator.com/item?id=${h.objectID}`);
    return {
      id: `hn:${h.objectID}`,
      source: 'hn',
      url,
      title,
      author: h.author || '',
      score: isComment
        ? `comment on #${h.parent_id}`
        : `${h.points ?? 0} pts / ${h.num_comments ?? 0} comments`,
      excerpt: stripHtml(text),
      fetched: new Date().toISOString(),
    };
  });
}

function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function main() {
  const { dryRun, query: adhocQuery } = parseArgs();

  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const hn = config.hn || {};
  const defaultTags = hn.default_tags || 'story';
  const hitsPerQuery = hn.hits_per_query || 50;

  let queries;
  if (adhocQuery) {
    queries = [{ name: `adhoc: ${adhocQuery}`, query: adhocQuery, tags: defaultTags }];
  } else {
    queries = (hn.queries || []).filter(q => q.enabled !== false);
  }

  if (queries.length === 0) {
    console.log('No enabled HN queries to run.');
    return;
  }

  console.log(`Scanning ${queries.length} HN query(ies)`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const seen = loadSeenIds();
  const admitted = [];
  const skipped = [];
  const errors = [];
  let totalFound = 0;

  const tasks = queries.map(q => async () => {
    const url = buildUrl(q.query, q.tags || defaultTags, hitsPerQuery);
    try {
      const json = await fetchJson(url);
      const items = parseHits(json);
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
      errors.push({ target: q.name, error: err.message });
    }
  });

  await parallelFetch(tasks, CONCURRENCY);

  const date = new Date().toISOString().slice(0, 10);
  if (!dryRun) {
    appendItems(admitted, skipped, { source: 'hn', date });
  }

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`HN scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Queries run:          ${queries.length - errors.length}/${queries.length}`);
  console.log(`Total hits found:     ${totalFound}`);
  console.log(`Admitted (prefilter): ${admitted.length}`);
  console.log(`Skipped:              ${skipped.length}`);

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e.target}: ${e.error}`);
  }

  if (admitted.length > 0) {
    console.log('\nAdmitted items:');
    for (const it of admitted.slice(0, 20)) {
      console.log(`  + ${it.title.slice(0, 80)}`);
    }
    if (admitted.length > 20) console.log(`  ... and ${admitted.length - 20} more`);
  }

  if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  else if (admitted.length > 0) console.log('\nResults appended to data/feed.md + data/scan-history.tsv');
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});

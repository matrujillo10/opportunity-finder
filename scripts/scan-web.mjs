#!/usr/bin/env node

/**
 * scan-web.mjs — Plain-HTTP web scanner for blogs, surveys, newspapers.
 *
 * Fetches each enabled URL in sources.yml `web.urls[]` AND `newspapers.urls[]`,
 * extracts a title plus the first 8KB of <main>/<article>/<body> text, runs
 * the keyword pre-filter, deduplicates by URL-hash, and appends admitted items
 * to data/feed.md. Items from `newspapers` are tagged `source: newspapers`;
 * items from `web.urls` are tagged `source: web`.
 *
 * No JS rendering. Pages that need JS belong in `x.searches` / `linkedin.*`
 * (Claude WebFetch inside the interactive `scan` mode).
 *
 * Usage:
 *   node scripts/scan-web.mjs
 *   node scripts/scan-web.mjs --url https://example.com/blog   # ad-hoc single URL
 *   node scripts/scan-web.mjs --section newspapers             # only newspapers
 *   node scripts/scan-web.mjs --dry-run
 */

import { readFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import yaml from 'js-yaml';
import {
  prefilter,
  loadSeenIds,
  appendItems,
} from './merge-feed.mjs';

const SOURCES_PATH = 'config/sources.yml';
const CONCURRENCY = 3;
const BODY_BUDGET = 8 * 1024;
const MIN_BODY_CHARS = 500;

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { dryRun: false, url: null, section: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') out.dryRun = true;
    else if (args[i] === '--url') out.url = args[++i];
    else if (args[i] === '--section') out.section = args[++i];
  }
  return out;
}

async function fetchText(url, userAgent, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': userAgent, 'Accept': 'text/html,*/*' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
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

// ── HTML extraction (conservative, no JS) ───────────────────────────

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? decodeEntities(stripTags(m[1])).trim() : '';
}

function extractBody(html) {
  // Prefer <main>, then <article>, then <body>.
  const regions = [
    /<main[^>]*>([\s\S]*?)<\/main>/i,
    /<article[^>]*>([\s\S]*?)<\/article>/i,
    /<body[^>]*>([\s\S]*?)<\/body>/i,
  ];
  for (const re of regions) {
    const m = html.match(re);
    if (m) return normalize(stripTags(m[1])).slice(0, BODY_BUDGET);
  }
  return normalize(stripTags(html)).slice(0, BODY_BUDGET);
}

function stripTags(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function normalize(s) {
  return decodeEntities(s).replace(/\s+/g, ' ').trim();
}

function stableId(url) {
  return `web:${createHash('sha1').update(url).digest('hex').slice(0, 12)}`;
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  const { dryRun, url: adhocUrl, section: sectionFilter } = parseArgs();

  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const web = config.web || {};
  const newspapers = config.newspapers || {};
  const userAgent = web.user_agent || newspapers.user_agent || 'opportunity-finder/0.1';
  const timeoutMs = web.timeout_ms || newspapers.timeout_ms || 15000;

  // Tag each target with its source section so we can record the right label.
  let targets;
  if (adhocUrl) {
    targets = [{ name: adhocUrl, url: adhocUrl, _section: 'web' }];
  } else {
    const webTargets = (web.urls || [])
      .filter(u => u.enabled !== false)
      .map(u => ({ ...u, _section: 'web' }));
    const newsTargets = (newspapers.urls || [])
      .filter(u => u.enabled !== false)
      .map(u => ({ ...u, _section: 'newspapers' }));

    if (sectionFilter === 'web') targets = webTargets;
    else if (sectionFilter === 'newspapers') targets = newsTargets;
    else targets = [...webTargets, ...newsTargets];
  }

  if (targets.length === 0) {
    console.log('No enabled web/newspaper URLs to scan.');
    return;
  }

  const webCount = targets.filter(t => t._section === 'web').length;
  const newsCount = targets.filter(t => t._section === 'newspapers').length;
  console.log(`Scanning ${targets.length} URL(s): ${webCount} web, ${newsCount} newspapers`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const seen = loadSeenIds();
  // Separate buckets per section so we write two feed sections with the right labels.
  const bySection = { web: { admitted: [], skipped: [] }, newspapers: { admitted: [], skipped: [] } };
  const errors = [];

  const tasks = targets.map(t => async () => {
    const section = t._section || 'web';
    try {
      const html = await fetchText(t.url, userAgent, timeoutMs);
      const title = extractTitle(html) || t.name;
      const body = extractBody(html);

      if (body.length < MIN_BODY_CHARS) {
        bySection[section].skipped.push({
          id: `${section}:${stableId(t.url).split(':')[1]}`,
          url: t.url,
          title,
          reason: 'noise',
        });
        return;
      }

      // Prefix id with section so web/newspapers ids never collide
      const id = `${section}:${stableId(t.url).split(':')[1]}`;
      if (seen.has(id)) {
        bySection[section].skipped.push({ id, url: t.url, title, reason: 'dup' });
        return;
      }

      const { admit, matched } = prefilter(`${title}\n\n${body}`);
      if (!admit) {
        seen.add(id);
        bySection[section].skipped.push({ id, url: t.url, title, reason: 'noise' });
        return;
      }

      seen.add(id);
      bySection[section].admitted.push({
        id,
        source: section,
        url: t.url,
        title,
        author: t.name,
        score: '',
        excerpt: body,
        matched,
        fetched: new Date().toISOString(),
      });
    } catch (err) {
      errors.push({ target: `[${section}] ${t.name || t.url}`, error: err.message });
    }
  });

  await parallelFetch(tasks, CONCURRENCY);

  const date = new Date().toISOString().slice(0, 10);
  if (!dryRun) {
    // Write each section separately so feed.md headings are accurate
    if (bySection.web.admitted.length + bySection.web.skipped.length > 0) {
      appendItems(bySection.web.admitted, bySection.web.skipped, { source: 'web', date });
    }
    if (bySection.newspapers.admitted.length + bySection.newspapers.skipped.length > 0) {
      appendItems(bySection.newspapers.admitted, bySection.newspapers.skipped, { source: 'newspapers', date });
    }
  }

  const admitted = [...bySection.web.admitted, ...bySection.newspapers.admitted];
  const skipped = [...bySection.web.skipped, ...bySection.newspapers.skipped];

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Web + newspapers scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`URLs fetched:             ${targets.length - errors.length}/${targets.length}`);
  console.log(`  web (blogs/surveys):    ${bySection.web.admitted.length} admitted`);
  console.log(`  newspapers:             ${bySection.newspapers.admitted.length} admitted`);
  console.log(`Total admitted:           ${admitted.length}`);
  console.log(`Skipped:                  ${skipped.length}`);

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e.target}: ${e.error}`);
  }

  if (admitted.length > 0) {
    console.log('\nAdmitted items:');
    for (const it of admitted.slice(0, 20)) {
      console.log(`  + ${it.title.slice(0, 80)}`);
    }
  }

  if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  else if (admitted.length > 0) console.log('\nResults appended to data/feed.md + data/scan-history.tsv');
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});

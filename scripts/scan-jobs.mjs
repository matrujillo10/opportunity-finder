#!/usr/bin/env node

/**
 * scan-jobs.mjs — Market-signal scanner via public career-page APIs.
 *
 * Hits Greenhouse / Ashby / Lever APIs for the companies in sources.yml `jobs.companies`.
 * Every admitted job is emitted to data/feed.md as a market signal — the hiring
 * itself is the signal, so this scanner BYPASSES the keyword prefilter in
 * merge-feed.mjs. Triage is expected to cluster items by role archetype to
 * surface things like "3+ companies opened Eval Engineer roles this week".
 *
 * Usage:
 *   node scripts/scan-jobs.mjs                   # all enabled companies
 *   node scripts/scan-jobs.mjs --company Letta   # single company by name fragment
 *   node scripts/scan-jobs.mjs --dry-run
 */

import { readFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import yaml from 'js-yaml';
import {
  loadSeenIds,
  appendItems,
} from './merge-feed.mjs';

const SOURCES_PATH = 'config/sources.yml';
const FETCH_TIMEOUT_MS = 15_000;
const CONCURRENCY = 6;

// ── CLI ─────────────────────────────────────────────────────────────

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { dryRun: false, company: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dry-run') out.dryRun = true;
    else if (args[i] === '--company') out.company = args[++i];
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
      headers: { 'User-Agent': userAgent, 'Accept': 'application/json' },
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
    while (i < tasks.length) await tasks[i++]();
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker)
  );
}

// ── API detection ───────────────────────────────────────────────────
// Adapted from career-ops/scan.mjs.

function detectApi(company) {
  // Explicit override
  if (company.api && company.api.includes('greenhouse')) {
    return { type: 'greenhouse', url: company.api };
  }
  if (company.api) {
    if (company.api.includes('ashby')) return { type: 'ashby', url: company.api };
    if (company.api.includes('lever')) return { type: 'lever', url: company.api };
  }

  const url = company.careers_url || '';

  // Ashby
  let m = url.match(/jobs\.ashbyhq\.com\/([^/?#]+)/);
  if (m) {
    return {
      type: 'ashby',
      url: `https://api.ashbyhq.com/posting-api/job-board/${m[1]}?includeCompensation=true`,
    };
  }

  // Lever
  m = url.match(/jobs\.lever\.co\/([^/?#]+)/);
  if (m) {
    return { type: 'lever', url: `https://api.lever.co/v0/postings/${m[1]}` };
  }

  // Greenhouse EU / job-boards
  m = url.match(/job-boards(?:\.eu)?\.greenhouse\.io\/([^/?#]+)/);
  if (m) {
    return {
      type: 'greenhouse',
      url: `https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs`,
    };
  }

  // Greenhouse classic
  m = url.match(/boards\.greenhouse\.io\/([^/?#]+)/);
  if (m) {
    return {
      type: 'greenhouse',
      url: `https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs`,
    };
  }

  return null;
}

// ── API parsers ─────────────────────────────────────────────────────

function parseGreenhouse(json, companyName) {
  const jobs = json.jobs || [];
  return jobs.map(j => ({
    title: j.title || '',
    url: j.absolute_url || '',
    company: companyName,
    location: j.location?.name || '',
    description: '',  // Greenhouse list endpoint doesn't include description
  }));
}

function parseAshby(json, companyName) {
  const jobs = json.jobs || [];
  return jobs.map(j => ({
    title: j.title || '',
    url: j.jobUrl || '',
    company: companyName,
    location: j.location || '',
    description: (j.descriptionPlain || '').slice(0, 600),
  }));
}

function parseLever(json, companyName) {
  if (!Array.isArray(json)) return [];
  return json.map(j => ({
    title: j.text || '',
    url: j.hostedUrl || '',
    company: companyName,
    location: j.categories?.location || '',
    description: (j.descriptionPlain || '').slice(0, 600),
  }));
}

const PARSERS = { greenhouse: parseGreenhouse, ashby: parseAshby, lever: parseLever };

// ── Role title filter ──────────────────────────────────────────────

function buildTitleFilter(filters) {
  if (!filters || filters.length === 0) return () => true;
  const needles = filters.map(s => s.toLowerCase());
  return (title) => {
    const t = (title || '').toLowerCase();
    return needles.some(n => t.includes(n));
  };
}

// ── Stable dedup id ─────────────────────────────────────────────────

function jobId(company, title, url) {
  const key = `${company}::${title}::${url}`.toLowerCase();
  return `jobs:${createHash('sha1').update(key).digest('hex').slice(0, 12)}`;
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  const { dryRun, company: companyFilter } = parseArgs();

  if (!existsSync(SOURCES_PATH)) {
    console.error(`Error: ${SOURCES_PATH} not found. Copy config/sources.example.yml → config/sources.yml.`);
    process.exit(1);
  }

  const config = yaml.load(readFileSync(SOURCES_PATH, 'utf-8'));
  const jobsCfg = config.jobs || {};
  const userAgent = jobsCfg.user_agent || 'opportunity-finder/0.1';
  const titleFilter = buildTitleFilter(jobsCfg.role_filters || []);

  const companies = (jobsCfg.companies || [])
    .filter(c => c.enabled !== false)
    .filter(c => !companyFilter || c.name.toLowerCase().includes(companyFilter.toLowerCase()))
    .map(c => ({ ...c, _api: detectApi(c) }));

  const withApi = companies.filter(c => c._api);
  const withoutApi = companies.filter(c => !c._api);

  if (withApi.length === 0) {
    console.log('No companies with detectable API. Check careers_url values in sources.yml jobs.companies.');
    if (withoutApi.length > 0) {
      console.log('\nCompanies skipped (no API detected):');
      for (const c of withoutApi) console.log(`  - ${c.name}: ${c.careers_url || '(no url)'}`);
    }
    return;
  }

  console.log(`Scanning ${withApi.length} company job boards via API (${withoutApi.length} skipped — no API detected)`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const seen = loadSeenIds();
  const admitted = [];
  const skipped = [];
  const errors = [];
  let totalFound = 0;
  let totalFiltered = 0;

  const tasks = withApi.map(c => async () => {
    try {
      const json = await fetchJson(c._api.url, userAgent);
      const rawJobs = PARSERS[c._api.type](json, c.name);
      totalFound += rawJobs.length;

      for (const j of rawJobs) {
        if (!j.title || !j.url) continue;

        if (!titleFilter(j.title)) {
          totalFiltered++;
          continue;
        }

        const id = jobId(j.company, j.title, j.url);
        if (seen.has(id)) {
          skipped.push({ id, url: j.url, title: j.title, reason: 'dup' });
          continue;
        }

        seen.add(id);
        admitted.push({
          id,
          source: 'jobs',
          url: j.url,
          title: `${j.company} — ${j.title}`,
          author: j.company,
          score: j.location || '',
          excerpt: j.description || `Role: ${j.title} @ ${j.company}${j.location ? ` (${j.location})` : ''}`,
          matched: ['job-signal'],
          fetched: new Date().toISOString(),
        });
      }
    } catch (err) {
      errors.push({ company: c.name, error: err.message });
    }
  });

  await parallelFetch(tasks, CONCURRENCY);

  const date = new Date().toISOString().slice(0, 10);
  if (!dryRun) {
    appendItems(admitted, skipped, { source: 'jobs', date });
  }

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Jobs scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Companies scanned:    ${withApi.length - errors.length}/${withApi.length}`);
  console.log(`Total jobs found:     ${totalFound}`);
  console.log(`Filtered by title:    ${totalFiltered}`);
  console.log(`New (admitted):       ${admitted.length}`);
  console.log(`Duplicates skipped:   ${skipped.length}`);

  if (withoutApi.length > 0) {
    console.log(`\nSkipped (no API detected):`);
    for (const c of withoutApi) console.log(`  - ${c.name}: ${c.careers_url || '(no url)'}`);
  }

  if (errors.length > 0) {
    console.log(`\nErrors (${errors.length}):`);
    for (const e of errors) console.log(`  ✗ ${e.company}: ${e.error}`);
  }

  if (admitted.length > 0) {
    console.log('\nNew roles:');
    for (const it of admitted.slice(0, 25)) {
      console.log(`  + ${it.title}`);
    }
    if (admitted.length > 25) console.log(`  ... and ${admitted.length - 25} more`);
  }

  if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  else if (admitted.length > 0) console.log('\nResults appended to data/feed.md + data/scan-history.tsv');

  console.log('\n→ Next: `/opportunity-finder triage` (cluster role archetypes to find unmet market needs)');
}

main().catch(err => {
  console.error('Fatal:', err.message);
  process.exit(1);
});

#!/usr/bin/env node

/**
 * doctor.mjs — Smoke test.
 *
 * Verifies that all required config files parse and all expected data files
 * exist / have correct headers. Exits 0 on success, 1 on failure.
 *
 * Invoked by Claude when the user runs /opportunity-finder doctor or asks
 * for a health check. Users never run this directly.
 */

import { readFileSync, existsSync, statSync } from 'fs';
import yaml from 'js-yaml';

const checks = [];

function check(name, fn) {
  try {
    fn();
    checks.push({ name, ok: true });
  } catch (err) {
    checks.push({ name, ok: false, error: err.message });
  }
}

function mustExist(path, kind = 'file') {
  if (!existsSync(path)) throw new Error(`${path} missing`);
  const s = statSync(path);
  if (kind === 'dir' && !s.isDirectory()) throw new Error(`${path} is not a directory`);
  if (kind === 'file' && !s.isFile()) throw new Error(`${path} is not a file`);
}

function parseYaml(path) {
  mustExist(path);
  try {
    return yaml.load(readFileSync(path, 'utf-8'));
  } catch (err) {
    throw new Error(`yaml parse: ${err.message}`);
  }
}

// ── Checks ──────────────────────────────────────────────────────────

check('config/profile.yml exists and parses', () => {
  const p = parseYaml('config/profile.yml');
  if (!p?.founder?.name) throw new Error('founder.name missing');
  if (!p?.interests?.domains?.length) throw new Error('interests.domains empty');
  if (!p?.unfair_advantages?.length) throw new Error('unfair_advantages empty');
  const w = p?.scoring_weights || {};
  const sum = Object.values(w).reduce((a, b) => a + (Number(b) || 0), 0);
  if (Math.abs(sum - 1.0) > 0.01) {
    throw new Error(`scoring_weights must sum to 1.0 (got ${sum.toFixed(2)})`);
  }
});

check('config/sources.yml exists and parses', () => {
  const s = parseYaml('config/sources.yml');
  if (!s?.reddit?.subs?.length) throw new Error('reddit.subs empty');
  if (!s?.hn?.queries?.length) throw new Error('hn.queries empty');
  if (s?.jobs && !Array.isArray(s.jobs.companies)) {
    throw new Error('jobs.companies must be an array if jobs section is present');
  }
  if (s?.newspapers && !Array.isArray(s.newspapers.urls)) {
    throw new Error('newspapers.urls must be an array if newspapers section is present');
  }
  if (s?.linkedin && !(Array.isArray(s.linkedin.profiles) || Array.isArray(s.linkedin.companies) || Array.isArray(s.linkedin.searches))) {
    throw new Error('linkedin section must have at least one of profiles/companies/searches as an array');
  }
  if (s?.influencers && !Array.isArray(s.influencers.people)) {
    throw new Error('influencers.people must be an array if influencers section is present');
  }
});

check('config/keywords.yml exists and compiles', () => {
  const k = parseYaml('config/keywords.yml');
  const signals = k?.signals || [];
  const noise = k?.noise || [];
  if (signals.length === 0) throw new Error('no signal regexes defined');
  for (const s of [...signals, ...noise]) {
    try { new RegExp(s, 'i'); }
    catch (err) { throw new Error(`bad regex "${s}": ${err.message}`); }
  }
});

check('config/ examples + opportunity template exist', () => {
  mustExist('config/profile.example.yml');
  mustExist('config/sources.example.yml');
  mustExist('config/keywords.example.yml');
  mustExist('config/opportunity.template.md');
});

check('data/ directory + feed.md + scan-history.tsv', () => {
  mustExist('data', 'dir');
  mustExist('data/feed.md');
  mustExist('data/scan-history.tsv');
  const header = readFileSync('data/scan-history.tsv', 'utf-8').split('\n')[0] || '';
  const expected = 'source_id\tfirst_seen\tsource\turl\ttitle_or_excerpt\tstatus';
  if (header !== expected) throw new Error('scan-history.tsv header mismatch');
});

check('data/x-queue.md + data/linkedin-queue.md exist', () => {
  mustExist('data/x-queue.md');
  mustExist('data/linkedin-queue.md');
});

check('opportunities/ directory', () => {
  mustExist('opportunities', 'dir');
});

check('modes/ directory + required modes', () => {
  mustExist('modes', 'dir');
  for (const m of ['scan.md', 'triage.md', 'validate.md', 'opportunity.md', 'deep.md']) {
    mustExist(`modes/${m}`);
  }
});

check('scripts/ directory + required scripts', () => {
  mustExist('scripts', 'dir');
  for (const f of [
    'scan-reddit.mjs', 'scan-hn.mjs', 'scan-web.mjs', 'scan-jobs.mjs',
    'build-x-queue.mjs', 'build-linkedin-queue.mjs',
    'merge-feed.mjs', 'dedup.mjs', 'doctor.mjs',
  ]) {
    mustExist(`scripts/${f}`);
  }
});

check('CLAUDE.md exists', () => mustExist('CLAUDE.md'));

// ── Report ──────────────────────────────────────────────────────────

let failed = 0;
for (const c of checks) {
  if (c.ok) console.log(`  ✓ ${c.name}`);
  else { console.log(`  ✗ ${c.name}\n      ${c.error}`); failed++; }
}

console.log('');
if (failed === 0) {
  console.log(`All ${checks.length} checks passed.`);
  process.exit(0);
} else {
  console.log(`${failed} of ${checks.length} check(s) failed.`);
  process.exit(1);
}

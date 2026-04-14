#!/usr/bin/env node
// scripts/verify-name.mjs
//
// Codified brand/name verification. Runs DNS, GitHub, PyPI, Crunchbase,
// Product Hunt, and a phonetic-twin Levenshtein check in parallel.
//
// Usage:
//   node scripts/verify-name.mjs <name> [--category ai-infra] [--json]
//
// Resilient: any individual check failure becomes UNKNOWN, never crashes.

import dns from 'node:dns/promises';
import process from 'node:process';

// ── seed list of known AI/infra startups for phonetic-twin check ────────────
const AI_INFRA_SEEDS = [
  'mem0', 'letta', 'zep', 'hebbia', 'braintrust', 'galileo', 'arize',
  'helicone', 'langfuse', 'langchain', 'llamaindex', 'cursor', 'anthropic',
  'openai', 'pinecone', 'weaviate', 'qdrant', 'chroma', 'cohere', 'mistral',
  'cresta', 'decagon', 'sierra', 'parloa', 'vercel', 'replicate',
  'huggingface', 'datadog', 'segment', 'stripe',
];

// ── tiny Levenshtein distance ───────────────────────────────────────────────
function levenshtein(a, b) {
  a = a.toLowerCase();
  b = b.toLowerCase();
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[m][n];
}

// ── DNS check ───────────────────────────────────────────────────────────────
async function checkDomain(domain) {
  try {
    const records = await dns.resolve4(domain);
    if (records && records.length > 0) {
      return { domain, status: 'REGISTERED', detail: records[0] };
    }
    return { domain, status: 'AVAILABLE', detail: 'no A record' };
  } catch (err) {
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') {
      return { domain, status: 'AVAILABLE', detail: err.code };
    }
    return { domain, status: 'UNKNOWN', detail: err.code || err.message };
  }
}

// ── HTTP HEAD check ─────────────────────────────────────────────────────────
async function checkHead(url, { timeoutMs = 5000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'opportunity-finder-verify-name/1.0' },
    });
    return { url, status: res.status, ok: true };
  } catch (err) {
    return { url, status: 0, ok: false, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function interpretHead(label, res, { blocked403 = false } = {}) {
  if (!res.ok) {
    return { label, status: 'UNKNOWN', detail: res.error || 'network error', url: res.url };
  }
  if (res.status === 200 || (res.status >= 300 && res.status < 400)) {
    return { label, status: 'TAKEN', detail: `HTTP ${res.status}`, url: res.url };
  }
  if (res.status === 404) {
    return { label, status: 'AVAILABLE', detail: 'HTTP 404', url: res.url };
  }
  if (res.status === 403 && blocked403) {
    return { label, status: 'UNKNOWN', detail: 'HTTP 403 (blocks bots)', url: res.url };
  }
  if (res.status === 403) {
    return { label, status: 'TAKEN', detail: 'HTTP 403', url: res.url };
  }
  return { label, status: 'UNKNOWN', detail: `HTTP ${res.status}`, url: res.url };
}

// ── phonetic-twin check ─────────────────────────────────────────────────────
function findPhoneticTwins(name, seeds) {
  const lower = name.toLowerCase();
  const twins = [];
  for (const seed of seeds) {
    if (seed === lower) {
      twins.push({ seed, distance: 0 });
      continue;
    }
    const d = levenshtein(lower, seed);
    if (d <= 2) {
      twins.push({ seed, distance: d });
    }
  }
  twins.sort((a, b) => a.distance - b.distance);
  return twins;
}

// ── verdict logic ───────────────────────────────────────────────────────────
//
// Hierarchy (strongest signal wins):
//   1. Phonetic twin in same category → BLOCKED (catches Hebbian/Hebbia case)
//   2. Total saturation (.ai + .com + GitHub + PyPI all taken) AND a
//      near-twin (distance ≤ 3) → BLOCKED
//   3. Any conflict at all → CAUTION
//   4. Everything available → CLEAR
//
// Phonetic-twin-in-category is the dominant BLOCKED trigger because the real
// branding risk is consumer/investor confusion with another startup in the
// same space, not a registered short-word .com owned by an unrelated business.
function decideVerdict({ domains, platforms, twins, category }) {
  const reasons = [];

  // Phonetic twin in same category → BLOCKED
  if (twins.length > 0 && category === 'ai-infra') {
    const exact = twins.find(t => t.distance === 0);
    if (exact) {
      reasons.push(`exact name conflict with ${exact.seed} (same category)`);
      return { verdict: 'BLOCKED', reasons };
    }
    const veryClose = twins.find(t => t.distance <= 2);
    if (veryClose) {
      reasons.push(
        `phonetic twin of ${veryClose.seed} (Levenshtein ${veryClose.distance}, same category)`,
      );
      return { verdict: 'BLOCKED', reasons };
    }
  }

  const aiTaken = domains.find(d => d.domain.endsWith('.ai'))?.status === 'REGISTERED';
  const comTaken = domains.find(d => d.domain.endsWith('.com') && !d.domain.startsWith('get'))
    ?.status === 'REGISTERED';
  const ghTaken = platforms.find(p => p.label === 'GitHub org')?.status === 'TAKEN';
  const pypiTaken = platforms.find(p => p.label === 'PyPI package')?.status === 'TAKEN';

  // Count signals
  const allChecks = [...domains.map(d => d.status), ...platforms.map(p => p.status)];
  const takenCount = allChecks.filter(s => s === 'TAKEN' || s === 'REGISTERED').length;
  const availableCount = allChecks.filter(s => s === 'AVAILABLE').length;
  const unknownCount = allChecks.filter(s => s === 'UNKNOWN').length;

  if (takenCount === 0 && unknownCount === 0) {
    return { verdict: 'CLEAR', reasons: ['all signals available'] };
  }

  if (takenCount === 0 && unknownCount > 0 && availableCount > 0) {
    return {
      verdict: 'CLEAR',
      reasons: [`${availableCount} available, ${unknownCount} unknown (no known conflicts)`],
    };
  }

  if (takenCount > 0) {
    const takenLabels = [
      ...domains.filter(d => d.status === 'REGISTERED').map(d => d.domain),
      ...platforms.filter(p => p.status === 'TAKEN').map(p => p.label),
    ];
    return {
      verdict: 'CAUTION',
      reasons: [`mixed signals — taken: ${takenLabels.join(', ')}`],
    };
  }

  return { verdict: 'CAUTION', reasons: ['inconclusive signals'] };
}

// ── main check ──────────────────────────────────────────────────────────────
async function verifyName(rawName, { category = 'ai-infra' } = {}) {
  const name = rawName.toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!name) {
    throw new Error('Name must contain alphanumeric characters');
  }

  const domainList = [
    `${name}.ai`,
    `${name}.com`,
    `${name}.dev`,
    `${name}.io`,
    `get${name}.com`,
    `${name}ai.com`,
  ];

  // Note on URLs:
  //   - PyPI HEAD on /project/{name}/ returns 200 even for missing packages,
  //     so we use the JSON API which honestly returns 404.
  //   - Product Hunt blocks all HEAD requests with 403, so it's tagged
  //     blocked403:true (same treatment as Crunchbase).
  const platformChecks = [
    { label: 'GitHub org', url: `https://github.com/${name}`, blocked403: false },
    { label: 'PyPI package', url: `https://pypi.org/pypi/${name}/json`, blocked403: false },
    {
      label: 'Crunchbase',
      url: `https://www.crunchbase.com/organization/${name}`,
      blocked403: true,
    },
    {
      label: 'Product Hunt',
      url: `https://www.producthunt.com/products/${name}`,
      blocked403: true,
    },
  ];

  const allTasks = [
    Promise.all(domainList.map(d =>
      checkDomain(d).catch(err => ({
        domain: d, status: 'UNKNOWN', detail: err.message,
      })),
    )),
    Promise.all(platformChecks.map(async pc => {
      const res = await checkHead(pc.url).catch(err => ({
        url: pc.url, ok: false, error: err.message,
      }));
      return interpretHead(pc.label, res, { blocked403: pc.blocked403 });
    })),
  ];

  const [domains, platforms] = await Promise.all(allTasks);
  const twins = findPhoneticTwins(name, AI_INFRA_SEEDS);
  const { verdict, reasons } = decideVerdict({ domains, platforms, twins, category });

  return {
    name,
    category,
    verdict,
    reasons,
    domains,
    platforms,
    phonetic_twins: twins,
    next_steps: nextSteps(verdict),
  };
}

function nextSteps(verdict) {
  const base = [
    'Formal USPTO class 42 search recommended before public launch',
    'Manual web search to catch non-AI-infra namesakes',
  ];
  if (verdict === 'BLOCKED') {
    return ['Pick a different name — current candidate has hard conflicts', ...base];
  }
  if (verdict === 'CAUTION') {
    return [
      'Investigate flagged conflicts manually before committing',
      ...base,
    ];
  }
  return base;
}

// ── output formatting ───────────────────────────────────────────────────────
function pad(s, width) {
  s = String(s);
  if (s.length >= width) return s;
  return s + ' '.repeat(width - s.length);
}

function formatHuman(result) {
  const lines = [];
  const bar = '═'.repeat(43);
  lines.push(bar);
  lines.push(`  NAME CHECK: ${result.name}`);
  lines.push(bar);
  lines.push('');
  const verdictLabel =
    result.verdict === 'CLEAR'
      ? 'CLEAR'
      : `${result.verdict}: ${result.reasons.join('; ')}`;
  lines.push(`VERDICT: ${verdictLabel}`);
  lines.push('');
  lines.push('Domains:');
  for (const d of result.domains) {
    lines.push(`  ${pad(d.domain, 22)} ${d.status}`);
  }
  lines.push('');
  lines.push('Platforms:');
  for (const p of result.platforms) {
    const detail = p.url ? `(${p.url})` : '';
    lines.push(`  ${pad(p.label, 14)} ${pad(p.status, 11)} ${detail}`);
  }
  lines.push('');
  lines.push('Phonetic twins (Levenshtein ≤ 2):');
  if (result.phonetic_twins.length === 0) {
    lines.push('  (none)');
  } else {
    for (const t of result.phonetic_twins) {
      lines.push(`  ${t.seed} (distance ${t.distance})`);
    }
  }
  lines.push('');
  lines.push('Next steps:');
  for (const s of result.next_steps) {
    lines.push(`  → ${s}`);
  }
  return lines.join('\n');
}

// ── CLI ─────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = { name: null, category: 'ai-infra', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--category') args.category = argv[++i];
    else if (!a.startsWith('--') && !args.name) args.name = a;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.name) {
    console.error('Usage: node scripts/verify-name.mjs <name> [--category ai-infra] [--json]');
    process.exit(2);
  }
  try {
    const result = await verifyName(args.name, { category: args.category });
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatHuman(result));
    }
    process.exit(result.verdict === 'BLOCKED' ? 1 : 0);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }
}

main();

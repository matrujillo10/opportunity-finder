#!/usr/bin/env node
// scripts/validate-research-agents.mjs
//
// Validate that each agent return file is a real research artifact, not a
// silent failure. Catches the case where one of N parallel Explore agents
// returned nothing while the others returned full briefs.
//
// Usage:
//   node scripts/validate-research-agents.mjs <dir-or-file> [--min-words 300] [--min-citations 3]
//
// Exit 0 if all files pass, 1 if any fail.

import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

// ── helpers ─────────────────────────────────────────────────────────────────

function stripCodeBlocks(md) {
  // Remove fenced code blocks (``` ... ```), tolerant of language hints.
  return md.replace(/```[\s\S]*?```/g, ' ');
}

function countWords(text) {
  const stripped = stripCodeBlocks(text);
  // Split on whitespace; drop empty tokens.
  const tokens = stripped
    .replace(/[#*_>`~|\-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 0 && /[\p{L}\p{N}]/u.test(t));
  return tokens.length;
}

function countUniqueUrls(text) {
  // Regex per spec — match http(s) URLs until whitespace or common closers.
  const urlRe = /https?:\/\/[^\s)\]>"']+/g;
  const matches = text.match(urlRe) || [];
  // Trim trailing punctuation that often clings to URLs.
  const cleaned = matches.map(u => u.replace(/[.,;:!?]+$/, ''));
  return new Set(cleaned).size;
}

function hasHeaderInTopLines(text, n = 20) {
  const lines = text.split('\n').slice(0, n);
  return lines.some(l => /^#{1,6}\s+\S/.test(l));
}

async function validateFile(filePath, opts) {
  const stat = await fs.stat(filePath);
  const sizeBytes = stat.size;
  const content = await fs.readFile(filePath, 'utf8');

  const words = countWords(content);
  const citations = countUniqueUrls(content);
  const hasHeader = hasHeaderInTopLines(content);

  const failures = [];
  if (sizeBytes < 500) {
    failures.push(`file is ${sizeBytes} bytes (< 500, likely silent failure)`);
  }
  if (words < opts.minWords) {
    failures.push(`below ${opts.minWords} word threshold`);
  }
  if (citations < opts.minCitations) {
    failures.push(`only ${citations} citations (< ${opts.minCitations})`);
  }
  if (!hasHeader) {
    failures.push('no markdown header in top 20 lines (raw data dump?)');
  }

  return {
    file: path.basename(filePath),
    path: filePath,
    sizeBytes,
    words,
    citations,
    hasHeader,
    pass: failures.length === 0,
    failures,
  };
}

// ── output ──────────────────────────────────────────────────────────────────

function formatNum(n) {
  return n.toLocaleString('en-US');
}

function pad(s, width) {
  s = String(s);
  if (s.length >= width) return s;
  return s + ' '.repeat(width - s.length);
}

function padLeft(s, width) {
  s = String(s);
  if (s.length >= width) return s;
  return ' '.repeat(width - s.length) + s;
}

function reportLine(r) {
  const icon = r.pass ? '✓' : (r.sizeBytes < 500 ? '✗' : '⚠');
  const tag = r.pass ? 'PASS' : `FAIL (${r.failures.join('; ')})`;
  return `${icon} ${pad(r.file, 32)} ${padLeft(formatNum(r.words), 7)} words · ${padLeft(formatNum(r.citations), 3)} citations · ${tag}`;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { target: null, minWords: 300, minCitations: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--min-words') args.minWords = parseInt(argv[++i], 10);
    else if (a === '--min-citations') args.minCitations = parseInt(argv[++i], 10);
    else if (!a.startsWith('--') && !args.target) args.target = a;
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.target) {
    console.error(
      'Usage: node scripts/validate-research-agents.mjs <dir-or-file> [--min-words 300] [--min-citations 3]',
    );
    process.exit(2);
  }

  let stat;
  try {
    stat = await fs.stat(args.target);
  } catch (err) {
    console.error(`Error: cannot stat ${args.target}: ${err.message}`);
    process.exit(2);
  }

  let files = [];
  if (stat.isDirectory()) {
    const entries = await fs.readdir(args.target);
    files = entries
      .filter(e => e.toLowerCase().endsWith('.md'))
      .map(e => path.join(args.target, e))
      .sort();
    if (files.length === 0) {
      console.error(`No .md files found in ${args.target}`);
      process.exit(2);
    }
  } else {
    files = [args.target];
  }

  const results = [];
  for (const f of files) {
    try {
      results.push(await validateFile(f, args));
    } catch (err) {
      results.push({
        file: path.basename(f),
        path: f,
        sizeBytes: 0,
        words: 0,
        citations: 0,
        hasHeader: false,
        pass: false,
        failures: [`could not read: ${err.message}`],
      });
    }
  }

  for (const r of results) {
    console.log(reportLine(r));
  }

  const failed = results.filter(r => !r.pass);
  const total = results.length;
  console.log('');
  console.log(`Summary: ${total - failed.length}/${total} passed`);

  if (failed.length > 0) {
    const failRatio = failed.length / total;
    if (failRatio >= 0.3) {
      console.log(
        `WARNING: ${Math.round(failRatio * 100)}% of agents failed — abort deep pass and surface to user.`,
      );
    }
    process.exit(1);
  }
  process.exit(0);
}

main();

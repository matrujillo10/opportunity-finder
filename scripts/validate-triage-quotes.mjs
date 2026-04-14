#!/usr/bin/env node
// validate-triage-quotes.mjs
//
// Extracts the verbatim blockquote attached to one or more feed item IDs.
// Used by `modes/triage.md` Step 4 to populate per-candidate detail blocks
// with the exact words from `data/feed.md` (no paraphrasing allowed).
//
// Usage:
//   node scripts/validate-triage-quotes.mjs <feed_path> <id_1> [<id_2> ...]
//
// Output (stdout, one line per id):
//   <id>\t<blockquote>
//
// The blockquote preserves internal newlines as the literal two-character
// sequence "\n" so each result fits on a single line. Quotes longer than
// 500 characters are truncated with a trailing "…".
//
// Exit code 0 if every id was found with a non-empty quote. Exit code 1
// if any id was missing or had an empty quote (still prints what it could).

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const HELP = `validate-triage-quotes.mjs — extract verbatim feed quotes by id

Usage:
  node scripts/validate-triage-quotes.mjs <feed_path> <id_1> [<id_2> ...]

Arguments:
  <feed_path>   path to data/feed.md (or any merge-feed.mjs output file)
  <id_n>        one or more feed item ids, e.g. reddit:t3_1abcdef, hn:39482011

Output:
  One line per id on stdout: "<id>\\t<blockquote>"
  Internal newlines in the blockquote are encoded as the two-character
  sequence "\\n". Quotes longer than 500 chars are truncated with "…".

Exit codes:
  0   every id was found with a non-empty quote
  1   one or more ids were missing or had an empty quote

Flags:
  -h, --help    show this message
`;

const MAX_QUOTE_CHARS = 500;

function printHelpAndExit(code = 0) {
  process.stdout.write(HELP);
  process.exit(code);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    printHelpAndExit(0);
  }
  if (args.length < 2) {
    process.stderr.write('error: need <feed_path> and at least one <id>\n\n');
    printHelpAndExit(1);
  }
  const [feedPath, ...ids] = args;
  return { feedPath, ids };
}

/**
 * Locate the feed entry whose `- **id:** {id}` line matches and return the
 * verbatim blockquote that follows it. The blockquote is defined as the
 * contiguous run of lines beginning with `> ` (or exactly `>`) that appears
 * after the metadata list. Lines are joined with `\n`; the leading `> `
 * marker is stripped from each line.
 *
 * Returns the joined quote string, or null if the id wasn't found.
 */
function extractQuote(feedLines, id) {
  const idMarker = `- **id:** ${id}`;
  let idLine = -1;
  for (let i = 0; i < feedLines.length; i++) {
    if (feedLines[i].trim() === idMarker) {
      idLine = i;
      break;
    }
  }
  if (idLine === -1) return null;

  // Walk forward past metadata until we find the first blockquote line.
  let i = idLine + 1;
  while (i < feedLines.length) {
    const line = feedLines[i];
    if (line.startsWith('> ') || line === '>') break;
    // Stop if we hit the next entry header without finding any quote.
    if (line.startsWith('### ')) return '';
    i++;
  }
  if (i >= feedLines.length) return '';

  const quoteLines = [];
  while (i < feedLines.length) {
    const line = feedLines[i];
    if (line.startsWith('> ')) {
      quoteLines.push(line.slice(2));
    } else if (line === '>') {
      quoteLines.push('');
    } else {
      break;
    }
    i++;
  }
  return quoteLines.join('\n');
}

/**
 * Encode a multi-line quote as a single line by replacing real newlines with
 * the literal two-character sequence "\n", then truncate to MAX_QUOTE_CHARS
 * with a trailing ellipsis if needed.
 */
function encodeQuote(quote) {
  let encoded = quote.replace(/\r\n/g, '\n').replace(/\n/g, '\\n');
  if (encoded.length > MAX_QUOTE_CHARS) {
    encoded = encoded.slice(0, MAX_QUOTE_CHARS - 1) + '…';
  }
  return encoded;
}

function main() {
  const { feedPath, ids } = parseArgs(process.argv);

  const resolvedPath = path.resolve(feedPath);
  if (!fs.existsSync(resolvedPath)) {
    process.stderr.write(`error: feed file not found: ${resolvedPath}\n`);
    process.exit(1);
  }

  const raw = fs.readFileSync(resolvedPath, 'utf8');
  const feedLines = raw.split('\n');

  let missing = 0;
  for (const id of ids) {
    const quote = extractQuote(feedLines, id);
    if (quote === null) {
      process.stderr.write(`missing: ${id}\n`);
      process.stdout.write(`${id}\t\n`);
      missing++;
      continue;
    }
    if (quote.trim() === '') {
      process.stderr.write(`empty: ${id}\n`);
      process.stdout.write(`${id}\t\n`);
      missing++;
      continue;
    }
    process.stdout.write(`${id}\t${encodeQuote(quote)}\n`);
  }

  process.exit(missing === 0 ? 0 : 1);
}

main();

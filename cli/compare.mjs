#!/usr/bin/env node
import { constants, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { compareManifests, parseManifest } from '../src/compare.mjs';
import { renderReport } from '../src/report.mjs';

export const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

const help = `Compare two FileLedger manifests.

bundlediff [--format json|markdown] BEFORE.json AFTER.json

JSON is the default and includes file paths and SHA-256 hashes.
Markdown includes counts only. Each manifest must be at most 8 MiB.
Exit codes are 0 for a match, 1 for differences, and 2 for invalid input or usage.
`;

async function readManifest(path, side) {
  if (typeof path !== 'string' || path.length === 0) {
    throw new Error(`The ${side.toLowerCase()} manifest path is required.`);
  }

  const tooLarge = 'A manifest must be at most 8 MiB.';
  try {
    // Nonblocking open prevents a named pipe from waiting for a writer before stat.
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile()) throw new Error('Expected a regular file.');
      if (info.size > MAX_MANIFEST_BYTES) throw new Error(tooLarge);

      // Read at most one byte beyond the limit even if the file grows after stat.
      const chunks = [];
      let length = 0;
      for await (const chunk of file.createReadStream({ start: 0, end: MAX_MANIFEST_BYTES, autoClose: false })) {
        length += chunk.length;
        if (length > MAX_MANIFEST_BYTES) throw new Error(tooLarge);
        chunks.push(chunk);
      }

      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length));
      } catch {
        throw new Error('Expected UTF-8 text.');
      }
      return parseManifest(text);
    } finally {
      await file.close();
    }
  } catch (error) {
    const detail = typeof error.code === 'string' && /^E[A-Z\d]+$/.test(error.code)
      ? `Unable to read the file (${error.code}).`
      : error.message;
    throw new Error(`${side} manifest ${JSON.stringify(path)}: ${detail}`, { cause: error });
  }
}

export async function compareFiles(before, after) {
  const previous = await readManifest(before, 'Before');
  const current = await readManifest(after, 'After');
  return compareManifests(previous, current);
}

export async function runCli(args, { stdout = process.stdout, stderr = process.stderr } = {}) {
  try {
    const { values, positionals } = parseArgs({
      args,
      options: {
        format: { type: 'string', default: 'json' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    });

    if (values.help) {
      stdout.write(help);
      return 0;
    }
    if (positionals.length !== 2) throw new Error('Provide a before manifest and an after manifest.');
    if (values.format !== 'json' && values.format !== 'markdown') {
      throw new Error('The output format must be json or markdown.');
    }

    const comparison = await compareFiles(...positionals);
    stdout.write(values.format === 'markdown'
      ? renderReport(comparison)
      : `${JSON.stringify(comparison, null, 2)}\n`);
    const { added, removed, modified } = comparison.counts;
    return added + removed + modified > 0 ? 1 : 0;
  } catch (error) {
    const message = error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
    stderr.write(`BundleDiff: ${message}\nUse --help for usage.\n`);
    return 2;
  }
}

function isCliEntry(path) {
  if (!path) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(path)).href;
  } catch {
    return false;
  }
}

if (isCliEntry(process.argv[1])) {
  process.exitCode = await runCli(process.argv.slice(2));
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAX_MANIFEST_BYTES } from './compare.mjs';

const entry = fileURLToPath(new URL('./compare.mjs', import.meta.url));
const before = fileURLToPath(new URL('../examples/before.json', import.meta.url));
const after = fileURLToPath(new URL('../examples/after.json', import.meta.url));

function run(...args) {
  const result = spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 5_000 });
  assert.ifError(result.error);
  return result;
}

test('CLI emits deterministic comparison JSON, count-only Markdown, and distinct status for a match', () => {
  const diff = run(before, after);
  assert.equal(diff.status, 1);
  assert.equal(diff.stderr, '');
  const comparison = JSON.parse(diff.stdout);
  assert.deepEqual(comparison.counts, { added: 1, removed: 1, modified: 1, unchanged: 1 });
  const changed = comparison.rows.find((row) => row.status === 'modified');
  assert.equal(changed.before.size, changed.after.size);
  assert.notEqual(changed.before.sha256, changed.after.sha256);
  assert.equal(run('--format', 'json', before, after).stdout, diff.stdout);

  const markdown = run(before, after, '--format=markdown');
  assert.equal(markdown.status, 1);
  assert.match(markdown.stdout, /\| 1 \| 1 \| 1 \| 1 \|/);
  assert.ok(!markdown.stdout.includes(changed.path));
  assert.ok(!markdown.stdout.includes(changed.after.sha256));

  const match = run(before, before);
  assert.equal(match.status, 0);
  assert.deepEqual(JSON.parse(match.stdout).counts, { added: 0, removed: 0, modified: 0, unchanged: 3 });
});

test('CLI rejects invalid inputs and usage without emitting a comparison', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bundlediff-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const corrupt = join(root, 'corrupt.json');
  const oversized = join(root, 'oversized.json');
  await writeFile(corrupt, Buffer.from([0xff]));
  await writeFile(oversized, '');
  await truncate(oversized, MAX_MANIFEST_BYTES + 1);

  const cases = [
    [[before, corrupt], /After manifest .*Expected UTF-8 text/],
    [[oversized, after], /Before manifest .*at most 8 MiB/],
    [[root, after], /Before manifest .*Expected a regular file/],
    [[before, after, '--format=xml'], /format must be json or markdown/],
    [[before], /Provide a before manifest and an after manifest/],
  ];
  for (const [args, message] of cases) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }

  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Exit codes are 0/);
});

test('CLI runs when its directory is reached through a symlink', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'bundlediff-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const alias = join(root, 'alias');
  await symlink(dirname(entry), alias, 'dir');
  const result = spawnSync(process.execPath, [join(alias, 'compare.mjs'), before, after], { encoding: 'utf8', timeout: 5_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).counts.modified, 1);
});

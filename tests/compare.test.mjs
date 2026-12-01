import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { compareManifests, compareReceipt, parseManifest, parseReceipt } from '../src/compare.mjs';

const sha256 = 'a'.repeat(64);

function manifest(files) {
  return JSON.stringify({format: 'hanziva-fileledger/v1', files});
}

function file(path, size = 1) {
  return {path, size, sha256};
}

function receipt(state, outputs) {
  return JSON.stringify({schema_version: 1, state, outputs});
}

function fixture(name) {
  return readFile(new URL(`../examples/${name}.json`, import.meta.url), 'utf8');
}

test('the example surfaces all manifest changes, including a same-size edit', async () => {
  const [beforeText, afterText] = await Promise.all([fixture('before'), fixture('after')]);
  const diff = compareManifests(parseManifest(beforeText), parseManifest(afterText));
  assert.deepEqual(diff.counts, {added: 1, removed: 1, modified: 1, unchanged: 1});
  assert.deepEqual(diff.rows.map(({path, status}) => [path, status]), [
    ['docs/hand-off.txt', 'unchanged'],
    ['draft-notes.txt', 'removed'],
    ['images/cover-description.txt', 'added'],
    ['reports/summary.csv', 'modified'],
  ]);
  const edit = diff.rows.at(-1);
  assert.equal(edit.before.size, edit.after.size);
  assert.notEqual(edit.before.sha256, edit.after.sha256);
  assert.equal(diff.rows[1].after, null);
  assert.equal(diff.rows[2].before, null);
});

test('the example receipt isolates the delivery subtree and reports each evidence status', async () => {
  const [receiptText, afterText] = await Promise.all([fixture('receipt'), fixture('after')]);
  const report = compareReceipt(parseReceipt(receiptText), parseManifest(afterText), 'delivery');
  assert.deepEqual(report.counts, {matched: 1, mismatched: 1, missing: 1, unrecorded: 1});
  assert.equal(report.ignored, 1);
  assert.deepEqual(report.rows.map(({manifestPath, status}) => [manifestPath, status]), [
    ['docs/hand-off.txt', 'matched'],
    ['reports/checkout.log', 'missing'],
    ['reports/proof.txt', 'unrecorded'],
    ['reports/summary.csv', 'mismatched'],
  ]);
  assert.equal(report.rows[2].problem, 'unreadable');
});

test('manifest validation rejects nonportable paths and conflicting path trees', () => {
  for (const path of ['../file', '/file', 'a//b', 'a/../b', 'C:/file', 'a\\b', 'LPT1.txt', 'a/.', 'a/ ', 'x\u0000y']) {
    assert.throws(() => parseManifest(manifest([file(path)])), /portable relative path/);
  }
  for (const paths of [['v', 'v'], ['v', 'v/name'], ['Folder/a', 'folder/b']]) {
    assert.throws(() => parseManifest(manifest(paths.map((path) => file(path)))), /repeats or conflicts/);
  }
  assert.throws(() => parseManifest(manifest([file('cafe\u0301.txt')])), /Unicode NFC/);
});

test('portable path validation rejects ligature aliases and preserves dotless i', () => {
  assert.throws(
    () => parseManifest(manifest([file('oﬃce/item.txt'), file('office/another.txt')])),
    /repeats or conflicts/,
  );
  const distinct = [file('ı.txt'), file('i.txt')];
  assert.deepEqual(parseManifest(manifest(distinct)).files, distinct);
});

test('document validation rejects duplicate JSON keys, bad hashes and unsafe sizes', () => {
  assert.throws(
    () => parseManifest('{"format":"wrong","f\\u006frmat":"hanziva-fileledger/v1","files":[]}'),
    /repeats JSON key/,
  );
  assert.throws(() => parseManifest(manifest([{...file('a'), sha256: `${sha256}\n`}])), /SHA-256/);
  assert.throws(() => parseManifest(manifest([file('a', Number.MAX_SAFE_INTEGER + 1)])), /safe integer/);
  assert.throws(() => parseManifest('null'), /files array/);
  assert.throws(() => parseReceipt(receipt('succeeded', [{path: 'a', problem: 'pending'}])), /supported problem/);
  assert.throws(() => parseReceipt(receipt('failed', [file('file'), file('FILE')])), /repeats or conflicts/);
});

test('receipt prefixes match whole path segments and normalize Unicode for FileLedger', () => {
  const target = parseManifest(manifest([file('café.txt')]));
  const captures = parseReceipt(receipt('succeeded', [
    file('deliver/cafe\u0301.txt'), file('delivery/café.txt'),
  ]));
  const report = compareReceipt(captures, target, 'deliver');
  assert.equal(report.counts.matched, 1);
  assert.equal(report.ignored, 1);
  assert.equal(report.rows[0].path, 'deliver/cafe\u0301.txt');
  assert.equal(report.rows[0].manifestPath, 'café.txt');
  assert.throws(() => compareReceipt(captures, target, '../deliver'), /portable relative path/);
  assert.equal(compareReceipt(parseReceipt(receipt('succeeded', [file('café.txt')])), target).counts.matched, 1);
});

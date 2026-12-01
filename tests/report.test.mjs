import assert from 'node:assert/strict';
import test from 'node:test';

import { compareManifests, compareReceipt } from '../src/compare.mjs';
import { renderHtmlReport, renderReport } from '../src/report.mjs';

test('reports keep evidence opt-in and display filenames as text', () => {
  const path = 'private/```\n[remote](https://example.invalid)\t<img src=x>&\u2028\u202e\u{e0001}';
  const outputPath = `private-prefix/${path}`;
  const previous = { path, size: 5, sha256: 'a'.repeat(64) };
  const current = { path, size: 5, sha256: 'b'.repeat(64) };
  const output = { ...current, path: outputPath };
  const diff = compareManifests({ files: [previous] }, { files: [current] });
  const unavailable = { path: 'private-prefix/unreadable.txt', problem: 'unreadable' };
  const check = { state: 'failed', outputs: [output, unavailable] };
  const receipt = {
    ...compareReceipt(check, { files: [current] }, 'private-prefix'),
    state: check.state,
    prefixValue: 'private-prefix',
    outputs: new Map(check.outputs.map((entry) => [entry.path, entry])),
    afterFiles: new Map([[path, current]]),
  };

  const summary = renderReport(diff, receipt);
  assert.match(summary, /\| 0 \| 0 \| 1 \| 0 \|/);
  assert.match(summary, /\*\*failed\*\*/);
  assert.match(summary, /\| 1 \| 0 \| 0 \| 1 \| 0 \|/);
  assert.doesNotMatch(summary, /private|example\.invalid|[ab]{64}/);
  assert.doesNotMatch(renderReport(diff), /Receipt/);

  const details = renderReport(diff, receipt, true);
  const lines = details.split('\n');
  assert.deepEqual(lines.filter((line) => line.startsWith('```')), ['```text', '```', '```text', '```']);
  assert.doesNotMatch(details, /[\p{Cf}\p{Zl}\p{Zp}]/u);
  const manifestFields = lines.find((line) => line.startsWith('modified\t')).split('\t');
  const receiptFields = lines.find((line) => line.startsWith('matched\t')).split('\t');
  assert.equal(JSON.parse(manifestFields[1]), path);
  assert.deepEqual(manifestFields.slice(2), [previous.sha256, current.sha256]);
  assert.equal(JSON.parse(receiptFields[1]), outputPath);
  assert.deepEqual(receiptFields.slice(2), [current.sha256, current.sha256]);

  const htmlSummary = renderHtmlReport(diff, receipt);
  assert.doesNotMatch(htmlSummary, /private|example\.invalid|[ab]{64}|<details>/);

  const htmlDetails = renderHtmlReport(diff, receipt, true);
  assert.match(htmlDetails, /<details>\s*<summary>Modified \(1\)<\/summary>/);
  assert.match(htmlDetails, /<details>\s*<summary>Matched \(1\)<\/summary>/);
  assert.match(htmlDetails, /<code>"private-prefix\/unreadable\.txt"<\/code><\/th>\s*<td>—<\/td>/);
  assert.match(htmlDetails, /&lt;img src=x&gt;&amp;/);
  assert.doesNotMatch(htmlDetails, /undefined|<(?:img|script|iframe)\b|[\p{Cf}\p{Zl}\p{Zp}]/u);
});

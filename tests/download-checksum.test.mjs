import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_CHECKSUM_CHARS,
  MAX_FILE_BYTES,
  expectedDigest,
  sha256File,
} from '../verify/checksum.mjs';

const archivedDownload = 'bundlediff_windows_amd64.zip';
const archivedSHA256 = 'd1bb27550675f2543343ce0dac001de31f0b4e2fb845d17894d80f438aa4c9c0';
const anotherSHA256 = 'a910a1f21e4833e9df4975f5138b0afe3a8d3de0e6b00f616e2e13ef48a40b39';

test('selects the named download from published-format checksum lines', () => {
  const checksums = [
    `${anotherSHA256}  bundlediff_windows_arm64.zip`,
    `${archivedSHA256.toUpperCase()}  ${archivedDownload}`,
  ];
  assert.equal(expectedDigest(`\uFEFF${checksums.join('\r\n')}\r\n`, archivedDownload), archivedSHA256);
  assert.equal(expectedDigest(`${archivedSHA256} *./${archivedDownload}`, archivedDownload), archivedSHA256);
});

test('accepts a bare digest or a BSD-tagged checksum for a filename containing spaces', () => {
  const filename = 'BundleDiff (second copy).zip';
  assert.equal(expectedDigest(`  ${archivedSHA256.toUpperCase()}\n`, filename), archivedSHA256);
  assert.equal(expectedDigest(`SHA256 (${filename}) = ${archivedSHA256}`, filename), archivedSHA256);
});

test('rejects missing and ambiguous checksum entries for the selected filename', () => {
  assert.throws(
    () => expectedDigest(`${archivedSHA256}  other-directory/${archivedDownload}`, archivedDownload),
    /no checksum entry matches/i,
  );
  assert.throws(
    () => expectedDigest(
      `${archivedSHA256}  ${archivedDownload}\n${anotherSHA256} *./${archivedDownload}`,
      archivedDownload,
    ),
    /more than one checksum entry/i,
  );
});

test('rejects malformed checksum lines and over-budget checksum text', () => {
  const malformed = `${archivedSHA256.slice(1)}z  ${archivedDownload}`;
  assert.throws(
    () => expectedDigest(`${anotherSHA256}  other.zip\n${malformed}`, archivedDownload),
    /invalid sha-256 checksum on line 2/i,
  );
  assert.throws(
    () => expectedDigest(' '.repeat(MAX_CHECKSUM_CHARS + 1), archivedDownload),
    /checksum text exceeds/i,
  );
});

test('hashes binary downloads and detects a one-byte change at the same size', async () => {
  const original = new File([Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0xff)], 'example.zip');
  const changed = new File([Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0xfe)], original.name);
  const checksum = '5239b442fa5772d90506618cec006511feaf53954f3a4e54921f3d5af9742777';

  assert.equal(original.size, changed.size);
  assert.equal(await sha256File(original), checksum);
  assert.notEqual(await sha256File(changed), checksum);
});

test('rejects oversized downloads before reading their bytes', async () => {
  const file = new File([], 'oversized.zip');
  Object.defineProperty(file, 'size', { value: MAX_FILE_BYTES + 1 });
  file.arrayBuffer = () => assert.fail('The size check must precede the download read.');

  await assert.rejects(sha256File(file), /32 MiB limit/);
});

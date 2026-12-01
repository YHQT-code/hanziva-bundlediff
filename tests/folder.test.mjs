import assert from 'node:assert/strict';
import test from 'node:test';

import { parseManifest } from '../src/compare.mjs';
import { folderLimits, manifestFromFolder, serializeManifest } from '../src/folder.mjs';

function pickedFile(path, contents) {
  const file = new File([contents], path.split('/').at(-1));
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
}

function unreadFile(path, size) {
  return {
    webkitRelativePath: path,
    size,
    arrayBuffer() { assert.fail('Metadata validation must finish before any content reads.'); },
  };
}

test('folder manifests hash browser files, remove only the folder name, and export deterministic FileLedger JSON', async () => {
  const progress = [];
  const folder = [pickedFile('Delivery/Delivery/cafe\u0301.txt', 'abc'), pickedFile('Delivery/.empty', '')];
  const result = await manifestFromFolder(folder, { onProgress: (step) => progress.push(step) });
  assert.deepEqual(result.files, [
    {path: '.empty', size: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'},
    {path: 'Delivery/café.txt', size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'},
  ]);
  assert.deepEqual(progress, [{completed: 0, total: 2}, {completed: 1, total: 2}, {completed: 2, total: 2}]);
  const exported = serializeManifest(result);
  assert.equal(JSON.parse(exported).format, 'hanziva-fileledger/v1');
  assert.deepEqual(parseManifest(exported), result);
  assert.equal(serializeManifest({files: [...result.files].reverse()}), exported);
});

test('folder preflight refuses mixed roots, nonportable or conflicting entries, and over-budget files without reading them', async () => {
  await assert.rejects(manifestFromFolder([]), /at least one readable file/);
  await assert.rejects(manifestFromFolder([unreadFile('readme.txt', 1)]), /relative file paths/);
  await assert.rejects(manifestFromFolder([unreadFile('A/file', 1), unreadFile('B/another', 1)]), /one folder at a time/);
  await assert.rejects(manifestFromFolder([unreadFile('A/../file', 1)]), /portable relative path/);
  await assert.rejects(manifestFromFolder([unreadFile('A/a', 1), unreadFile('A/a', 1)]), /repeats or conflicts/);
  await assert.rejects(manifestFromFolder([unreadFile('A/Dir/a', 1), unreadFile('A/dir/b', 1)]), /repeats or conflicts/);
  await assert.rejects(manifestFromFolder([unreadFile('A/café', 1), unreadFile('A/cafe\u0301', 1)]), /repeats or conflicts/);
  await assert.rejects(manifestFromFolder([unreadFile('A/big', folderLimits.maxFileBytes + 1)]), /per-file limit/);
  await assert.rejects(manifestFromFolder(Array(folderLimits.maxFiles + 1).fill(unreadFile('A/file', 1))), /1,000 files/);
  const manyLargeFiles = Array.from({length: folderLimits.maxTotalBytes / folderLimits.maxFileBytes + 1},
    (_, index) => unreadFile(`A/${index}`, folderLimits.maxFileBytes));
  await assert.rejects(manifestFromFolder(manyLargeFiles), /total limit/);
});

test('abort during a browser read prevents a partial manifest or further reads', async () => {
  const controller = new AbortController();
  const progress = [];
  let resolveRead;
  const read = new Promise((resolve) => { resolveRead = resolve; });
  const first = {webkitRelativePath: 'A/first', size: 1, arrayBuffer: () => read};
  const hashing = manifestFromFolder([first, unreadFile('A/second', 1)], {
    signal: controller.signal,
    onProgress: (step) => progress.push(step),
  });
  const aborted = assert.rejects(hashing, {name: 'AbortError'});
  controller.abort();
  resolveRead(new ArrayBuffer(1));
  await aborted;
  assert.deepEqual(progress, [{completed: 0, total: 2}]);
});

test('changed or inaccessible browser files do not produce a manifest', async () => {
  const changed = {webkitRelativePath: 'A/changed', size: 2, arrayBuffer: async () => new ArrayBuffer(1)};
  await assert.rejects(manifestFromFolder([changed]), /changed size/);
  const locked = {webkitRelativePath: 'A/locked', size: 1, arrayBuffer: async () => { throw Error('locked'); }};
  await assert.rejects(manifestFromFolder([locked]), /Could not read "locked"/);
});

import { compareManifests, parseManifest } from '../src/compare.mjs';
import { folderLimits, manifestFromFolder, serializeManifest } from '../src/folder.mjs';

const maxReferenceBytes = 8 * 1024 * 1024;
const changeLimit = 50;
const numberFormat = new Intl.NumberFormat('en-US');
const byId = (id) => document.getElementById(id);
const form = byId('folder-form');
const folderInput = byId('folder-input');
const referenceInput = byId('reference-file');
const folderName = byId('folder-name');
const referenceName = byId('reference-name');
const removeReference = byId('remove-reference');
const progress = byId('folder-progress');
const submit = byId('folder-submit');
const sampleButton = byId('load-sample');
const status = byId('folder-status');
const folderResult = byId('folder-result');
const download = byId('download-manifest');
const checkResult = byId('check-result');
const changesBody = byId('changes-body');
const changesSummary = byId('changes-summary');
const canHash = Boolean(globalThis.crypto?.subtle);
const canChooseFolder = canHash && 'webkitdirectory' in folderInput;
const counts = [
  { key: 'added', label: 'Extra', output: byId('count-extra') },
  { key: 'removed', label: 'Missing', output: byId('count-missing') },
  { key: 'modified', label: 'Modified', output: byId('count-modified') },
  { key: 'unchanged', label: 'Unchanged', output: byId('count-unchanged') },
];
const labels = Object.fromEntries(counts.map(({ key, label }) => [key, label]));

let files = [];
let selectedFolder = '';
let reference;
let currentRun;
let manifest;

function showSelection() {
  folderName.textContent = selectedFolder || 'No folder selected';
  referenceName.textContent = reference?.name ?? 'No reference selected';
  removeReference.hidden = !reference;
  submit.textContent = reference ? 'Check folder' : 'Build manifest';
  submit.disabled = !canHash || !files.length || Boolean(currentRun);
}

function resetOutput() {
  manifest = undefined;
  folderResult.hidden = checkResult.hidden = true;
  download.disabled = true;
  changesBody.replaceChildren();
  changesSummary.textContent = '';
}

function selectionChanged() {
  currentRun?.abort();
  currentRun = undefined;
  progress.hidden = true;
  resetOutput();
  showSelection();
  if (!canHash) {
    status.textContent = 'Folder hashing needs Web Crypto. Open the HTTPS version or use the FileLedger command.';
  } else if (files.length) {
    status.textContent = `${numberFormat.format(files.length)} selected ${files.length === 1 ? 'file' : 'files'}.`;
  } else if (!canChooseFolder) {
    status.textContent = 'Folder selection is unavailable in this browser. Try the sample or use the FileLedger command.';
  } else {
    status.textContent = 'Choose a folder or load the sample.';
  }
}

async function readReference(file, signal) {
  if (file.size > maxReferenceBytes) throw new Error('The reference manifest exceeds 8 MiB.');
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch (error) {
    signal.throwIfAborted();
    throw new Error('Could not read the selected reference manifest.', { cause: error });
  }
  signal.throwIfAborted();
  if (bytes.byteLength > maxReferenceBytes) throw new Error('The reference manifest exceeds 8 MiB.');

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw new Error('The reference manifest must be UTF-8 JSON.', { cause: error });
  }
  return parseManifest(text);
}

function showComparison(comparison) {
  for (const { key, output } of counts) {
    output.textContent = numberFormat.format(comparison.counts[key]);
  }
  const changes = comparison.rows.filter((row) => row.status !== 'unchanged');
  const visible = changes.slice(0, changeLimit);
  const fragment = document.createDocumentFragment();
  for (const { path, status: state } of visible) {
    const row = document.createElement('tr');
    const pathCell = document.createElement('th');
    pathCell.scope = 'row';
    pathCell.textContent = path;
    const statusCell = document.createElement('td');
    statusCell.textContent = labels[state];
    row.append(pathCell, statusCell);
    fragment.append(row);
  }
  changesBody.replaceChildren(fragment);
  changesSummary.textContent = changes.length
    ? `Showing ${numberFormat.format(visible.length)} of ${numberFormat.format(changes.length)} changed paths.`
    : 'No changed paths.';
  checkResult.hidden = false;
  return changes.length;
}

async function run() {
  if (submit.disabled) return;
  const request = new AbortController();
  currentRun = request;
  const selectedFiles = files;
  const selectedReference = reference;
  resetOutput();
  showSelection();
  try {
    let expected;
    if (selectedReference) {
      status.textContent = 'Reading the reference manifest…';
      expected = await readReference(selectedReference, request.signal);
      if (currentRun !== request) return;
    }
    status.textContent = 'Calculating SHA-256 for the selected files…';
    const actual = await manifestFromFolder(selectedFiles, {
      signal: request.signal,
      onProgress({ completed, total }) {
        if (currentRun !== request) return;
        progress.max = total;
        progress.value = completed;
        progress.hidden = false;
      },
    });
    if (currentRun !== request) return;

    manifest = actual;
    byId('manifest-count').textContent = numberFormat.format(actual.files.length);
    folderResult.hidden = false;
    download.disabled = false;
    if (expected) {
      const changed = showComparison(compareManifests(expected, actual));
      status.textContent = changed ? 'Folder check complete. Differences found.' : 'The folder matches the reference manifest.';
    } else {
      status.textContent = 'Manifest ready to download.';
    }
  } catch (error) {
    if (currentRun !== request) return;
    resetOutput();
    status.textContent = error.message || 'The folder could not be processed.';
  } finally {
    if (currentRun === request) {
      currentRun = undefined;
      progress.hidden = true;
      showSelection();
    }
  }
}

function sampleFile(path, contents) {
  const file = new File([contents], path.split('/').at(-1));
  Object.defineProperty(file, 'webkitRelativePath', { value: `Sample delivery/${path}` });
  return file;
}

function loadSample() {
  folderInput.value = referenceInput.value = '';
  files = [sampleFile('notes.txt', 'abd'), sampleFile('images/extra.txt', 'extra'), sampleFile('.keep', '')];
  selectedFolder = 'Sample delivery/';
  const expected = serializeManifest({ files: [
    { path: 'notes.txt', size: 3, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' },
    { path: 'docs/missing.txt', size: 7, sha256: 'ffa63583dfa6706b87d284b86b0d693a161e4840aad2c5cf6b5d27c3b9621f7d' },
    { path: '.keep', size: 0, sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
  ] });
  reference = new File([expected], 'sample-reference.json', { type: 'application/json' });
  selectionChanged();
  void run();
}

folderInput.addEventListener('change', () => {
  const selected = folderInput.files;
  if (selected.length > folderLimits.maxFiles) {
    files = [];
    selectedFolder = '';
    folderInput.value = '';
    selectionChanged();
    status.textContent = `Choose a folder containing at most ${numberFormat.format(folderLimits.maxFiles)} files.`;
    return;
  }
  files = Array.from(selected);
  selectedFolder = files[0]?.webkitRelativePath.split('/')[0] ?? '';
  if (selectedFolder) selectedFolder += '/';
  selectionChanged();
});

referenceInput.addEventListener('change', () => {
  reference = referenceInput.files[0];
  selectionChanged();
});

removeReference.addEventListener('click', () => {
  referenceInput.value = '';
  reference = undefined;
  selectionChanged();
  referenceInput.focus();
});

form.addEventListener('reset', (event) => {
  event.preventDefault();
  folderInput.value = referenceInput.value = '';
  files = [];
  selectedFolder = '';
  reference = undefined;
  selectionChanged();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void run();
});

sampleButton.addEventListener('click', loadSample);
download.addEventListener('click', () => {
  if (!manifest) return;
  const contents = serializeManifest(manifest);
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'fileledger-manifest.json';
  try {
    document.body.append(link);
    link.click();
    status.textContent = 'Manifest download prepared. Save it outside the folder it describes.';
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
});

folderInput.disabled = !canChooseFolder;
sampleButton.disabled = !canHash;
selectionChanged();

import { compareManifests, compareReceipt, parseManifest, parseReceipt } from './compare.mjs';
import { folderLimits, manifestFromFolder, serializeManifest } from './folder.mjs';
import { renderHtmlReport, renderReport } from './report.mjs';

const get = (id) => document.getElementById(id);
const formatNumber = new Intl.NumberFormat().format;
const form = get('comparison-form');
const prefix = get('receipt-prefix');
const compareButton = get('compare-button');
const exampleButton = get('load-example');
const shareExample = get('share-example');
const results = get('results');
const reportEvidence = get('report-evidence');
const downloadReport = get('download-report');
const downloadHtmlReport = get('download-html-report');
const loadSize = 40;

const slots = {
  before: { label: 'Before manifest', prompt: 'Choose a FileLedger JSON', input: get('before-file'), folderInput: get('before-folder') },
  after: { label: 'After manifest', prompt: 'Choose a FileLedger JSON', input: get('after-file'), folderInput: get('after-folder') },
  receipt: { label: 'Run receipt', prompt: 'Choose a RunReceipt JSON', input: get('receipt-file') },
};
const canChooseFolder = 'webkitdirectory' in slots.before.folderInput && Boolean(globalThis.crypto?.subtle);
const manifestStatuses = ['added', 'removed', 'modified', 'unchanged'];
const receiptStatuses = ['matched', 'mismatched', 'missing', 'unrecorded'];
const names = { added: 'Added', removed: 'Removed', modified: 'Modified', unchanged: 'Unchanged',
  matched: 'Matched', mismatched: 'Mismatched', missing: 'Missing', unrecorded: 'Unrecorded',
  running: 'Running', succeeded: 'Succeeded', failed: 'Failed', incomplete: 'Incomplete' };

let generation = 0;
let busy = false;
let diff;
let receiptResults;
let filter = 'all';
let fileLimit = loadSize;
let receiptLimit = loadSize;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function setMessage(id, message = '') {
  const element = get(id);
  element.textContent = message;
  element.hidden = !message;
}

function renderControls() {
  const hashing = Object.values(slots).some((slot) => slot.selected?.controller);
  exampleButton.disabled = busy;
  compareButton.disabled = busy || hashing || !slots.before.selected || !slots.after.selected;
  reportEvidence.disabled = downloadHtmlReport.disabled = downloadReport.disabled = busy || !diff;
  get('prefix-control').hidden = !slots.receipt.selected;
  for (const [key, slot] of Object.entries(slots)) {
    const { selected } = slot;
    const label = get(`${key}-name`);
    const fileCount = selected?.manifest?.files.length;
    const caption = fileCount === undefined ? selected?.name : `${selected.name} · ${formatNumber(fileCount)} ${fileCount === 1 ? 'file' : 'files'}`;
    label.textContent = caption ?? slot.prompt;
    label.title = caption ?? '';
    const card = slot.input.closest('.source-card');
    card.classList.toggle('has-file', Boolean(selected));
    card.querySelector('[data-clear]').hidden = !selected;
    if (slot.folderInput) {
      get(`${key}-progress`).hidden = !selected?.controller;
      card.querySelector('[data-manifest]').hidden = !selected?.manifest;
      setMessage(`${key}-error`, slot.folderError);
    }
  }
}

function clearResults() {
  diff = undefined;
  receiptResults = undefined;
  reportEvidence.checked = false;
  get('comparison-announcement').textContent = '';
  results.hidden = true;
  get('empty-result').hidden = false;
  get('empty-result').querySelector('p').textContent = slots.before.selected && slots.after.selected
    ? 'Run the comparison to review these files.'
    : 'Choose folders or manifests, or load the bundled example.';
}

function inputsChanged() {
  generation++;
  busy = false;
  setMessage('app-error');
  setMessage('app-notice');
  clearResults();
  renderControls();
}

function selectSource(slot, selected) {
  slot.selected?.controller?.abort();
  slot.selected = selected;
  slot.folderError = '';
  slot.input.value = '';
  if (slot.folderInput) slot.folderInput.value = '';
}

async function chooseFolder(key, slot) {
  const files = Array.from(slot.folderInput.files);
  if (!files.length) return;

  const controller = new AbortController();
  const source = { kind: 'folder', name: `${files[0].webkitRelativePath.split('/')[0]}/`, controller };
  const progress = get(`${key}-progress`);
  const bar = progress.querySelector('progress');
  const count = progress.querySelector('span');
  function showProgress({ completed, total }) {
    if (slot.selected !== source) return;
    bar.max = total;
    bar.value = completed;
    count.textContent = `${formatNumber(completed)} / ${formatNumber(total)} hashed`;
  }

  selectSource(slot, source);
  showProgress({ completed: 0, total: files.length });
  inputsChanged();
  try {
    const manifest = await manifestFromFolder(files, { signal: controller.signal, onProgress: showProgress });
    if (slot.selected !== source) return;
    source.controller = undefined;
    source.manifest = manifest;
  } catch (error) {
    if (slot.selected !== source) return;
    selectSource(slot);
    slot.folderError = error.message;
  }
  renderControls();
}

function statusTag(status, text = names[status]) {
  return node('span', `tag is-${status}`, text);
}

function renderStats() {
  const summary = get('summary');
  const buttons = manifestStatuses.map((status) => {
    const button = node('button', `summary-stat is-${status}`);
    button.type = 'button';
    button.dataset.filter = status;
    const label = node('span', 'summary-label');
    label.append(node('span', 'status-dot'), names[status]);
    button.append(label, node('span', 'summary-value', formatNumber(diff.counts[status])));
    button.addEventListener('click', () => setFilter(status === filter ? 'all' : status));
    return button;
  });
  summary.replaceChildren(...buttons);
}

function addFileEvidence(container, label, entry, emptyLabel = 'Absent') {
  const fieldset = node('div');
  fieldset.append(node('dt', '', label));
  if (entry) {
    fieldset.append(node('dd', '', `${formatNumber(entry.size)} bytes`),
      node('dd', '', entry.sha256));
  } else {
    fieldset.append(node('dd', '', emptyLabel));
  }
  container.append(fieldset);
}

function fileRow(row) {
  const details = node('details', 'file-entry');
  const summary = node('summary');
  summary.append(node('span', 'filename', row.path), statusTag(row.status));
  const evidence = node('dl', 'file-detail');
  addFileEvidence(evidence, 'Before', row.before);
  addFileEvidence(evidence, 'After', row.after);
  details.append(summary, evidence);
  return details;
}

function renderFiles() {
  const visible = filter === 'all' ? diff.rows : diff.rows.filter((row) => row.status === filter);
  get('show-all').setAttribute('aria-pressed', String(filter === 'all'));
  for (const button of get('summary').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
  }

  const fileCount = formatNumber(visible.length);
  const context = filter === 'all'
    ? `${fileCount} ${visible.length === 1 ? 'file' : 'files'} across both manifests`
    : `${fileCount} ${filter} ${visible.length === 1 ? 'file' : 'files'}`;
  get('files-context').textContent = context;
  const list = get('file-list');
  const entries = visible.slice(0, fileLimit).map(fileRow);
  list.replaceChildren(...(entries.length ? entries : [node('p', 'list-empty', 'No files in this view.')]));

  const more = get('show-more');
  more.hidden = visible.length <= fileLimit;
  more.textContent = `Show ${Math.min(loadSize, Math.max(0, visible.length - fileLimit))} more files`;
}

function setFilter(next) {
  filter = next;
  fileLimit = loadSize;
  renderFiles();
}

function renderReceipt() {
  const receiptSection = get('receipt-results');
  receiptSection.hidden = !receiptResults;
  get('result-grid').classList.toggle('has-receipt', Boolean(receiptResults));
  if (!receiptResults) return;

  const { state, prefixValue, counts, rows, ignored, outputs, afterFiles } = receiptResults;
  const stateBadge = get('receipt-state');
  stateBadge.className = `state-badge is-${state}`;
  stateBadge.textContent = names[state];
  const countText = `${formatNumber(rows.length)} ${rows.length === 1 ? 'output' : 'outputs'} ${prefixValue ? `under ${prefixValue}/` : 'from the receipt root'}`;
  get('receipt-context').textContent = ignored ? `${countText} · ${formatNumber(ignored)} outside prefix` : countText;
  get('receipt-totals').replaceChildren(...receiptStatuses.map((status) =>
    statusTag(status, `${formatNumber(counts[status])} ${names[status].toLowerCase()}`)));

  const entries = rows.slice(0, receiptLimit).map((row) => {
    const item = node('li', 'receipt-item');
    const details = node('details');
    const summary = node('summary');
    summary.append(node('span', 'filename', row.path), statusTag(row.status));
    const evidence = node('dl', 'file-detail');
    addFileEvidence(evidence, 'Receipt recorded', row.problem ? null : outputs.get(row.path), 'Unavailable');
    addFileEvidence(evidence, 'After manifest', afterFiles.get(row.manifestPath));
    details.append(summary, evidence);
    item.append(details);
    return item;
  });
  const empty = node('li', 'list-empty', 'No recorded outputs fit this prefix.');
  get('receipt-list').replaceChildren(...(entries.length ? entries : [empty]));
  const more = get('receipt-more');
  more.hidden = rows.length <= receiptLimit;
  more.textContent = `Show ${Math.min(loadSize, Math.max(0, rows.length - receiptLimit))} more outputs`;
}

async function readSelected(key, parser) {
  const { selected, label } = slots[key];
  try {
    return selected.manifest ?? parser(await selected.read());
  } catch (error) {
    throw new Error(`${label} could not be read. ${error.message}`);
  }
}

async function compare(request) {
  try {
    const [before, after, receipt] = await Promise.all([
      readSelected('before', parseManifest),
      readSelected('after', parseManifest),
      slots.receipt.selected && readSelected('receipt', parseReceipt),
    ]);
    if (request !== generation) return;

    const prefixValue = prefix.value;
    const nextDiff = compareManifests(before, after);
    const nextReceipt = receipt
      ? { ...compareReceipt(receipt, after, prefixValue), state: receipt.state, prefixValue,
        outputs: new Map(receipt.outputs.map((output) => [output.path, output])),
        afterFiles: new Map(after.files.map((file) => [file.path, file])) }
      : undefined;
    diff = nextDiff;
    receiptResults = nextReceipt;
    filter = 'all';
    fileLimit = loadSize;
    receiptLimit = loadSize;
    renderStats();
    renderFiles();
    renderReceipt();
    get('empty-result').hidden = true;
    results.hidden = false;
    get('comparison-announcement').textContent = manifestStatuses.map((status) =>
      `${formatNumber(diff.counts[status])} ${status}`).join(', ') + '.';
  } catch (error) {
    if (request === generation) {
      clearResults();
      setMessage('app-error', error.message);
    }
  } finally {
    if (request === generation) {
      busy = false;
      renderControls();
    }
  }
}

function startRequest() {
  busy = true;
  reportEvidence.checked = false;
  get('comparison-announcement').textContent = '';
  setMessage('app-error');
  setMessage('app-notice');
  renderControls();
  return ++generation;
}

async function loadExample() {
  const request = startRequest();
  try {
    const pairs = await Promise.all(Object.keys(slots).map(async (key) => {
      const name = `${key}.json`;
      const response = await fetch(new URL(`../examples/${name}`, import.meta.url));
      if (!response.ok) throw new Error('The example files are unavailable.');
      const content = await response.text();
      return [key, { name, read: () => content }];
    }));
    if (request !== generation) return;
    for (const [key, file] of pairs) selectSource(slots[key], file);
    prefix.value = 'delivery';
    renderControls();
    await compare(request);
  } catch {
    if (request === generation) {
      busy = false;
      renderControls();
      setMessage('app-error', 'The example files are unavailable. Choose local folders or manifests to continue.');
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!compareButton.disabled) void compare(startRequest());
});
exampleButton.addEventListener('click', () => void loadExample());
function downloadFile(content, type, filename) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = node('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
downloadReport.addEventListener('click', () => {
  downloadFile(renderReport(diff, receiptResults, reportEvidence.checked), 'text/markdown;charset=utf-8', 'bundlediff-report.md');
});
downloadHtmlReport.addEventListener('click', () => {
  downloadFile(renderHtmlReport(diff, receiptResults, reportEvidence.checked), 'text/html;charset=utf-8', 'bundlediff-report.html');
});
shareExample.addEventListener('click', async (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  try {
    await navigator.clipboard.writeText(shareExample.href);
    setMessage('app-notice', 'Example link copied.');
  } catch {
    setMessage('app-notice', `Copy this example link: ${shareExample.href}`);
  }
});
get('show-all').addEventListener('click', () => setFilter('all'));
get('show-more').addEventListener('click', () => { fileLimit += loadSize; renderFiles(); });
get('receipt-more').addEventListener('click', () => { receiptLimit += loadSize; renderReceipt(); });
prefix.addEventListener('input', inputsChanged);

for (const [key, slot] of Object.entries(slots)) {
  slot.input.setAttribute('aria-label', slot.label);
  slot.input.addEventListener('change', () => {
    const file = slot.input.files[0];
    if (!file) return;
    selectSource(slot, { name: file.name, read: () => file.text() });
    inputsChanged();
  });
  document.querySelector(`[data-clear="${key}"]`).addEventListener('click', () => {
    const previousInput = slot.selected?.kind === 'folder' ? slot.folderInput : slot.input;
    selectSource(slot);
    if (key === 'receipt') prefix.value = '';
    inputsChanged();
    previousInput.focus();
  });
  if (slot.folderInput) {
    get(`${key}-folder-options`).hidden = !canChooseFolder;
    slot.folderInput.disabled = !canChooseFolder;
    slot.folderInput.addEventListener('change', () => void chooseFolder(key, slot));
    document.querySelector(`[data-manifest="${key}"]`).addEventListener('click', () => {
      if (slot.selected?.manifest) {
        downloadFile(serializeManifest(slot.selected.manifest), 'application/json;charset=utf-8', `bundlediff-${key}.json`);
      }
    });
  }
}

const formatMiB = (bytes) => formatNumber(bytes / (1024 * 1024));
get('folder-guidance').textContent = canChooseFolder
  ? `Each folder allows ${formatNumber(folderLimits.maxFiles)} files, ${formatMiB(folderLimits.maxFileBytes)} MiB per file and ${formatMiB(folderLimits.maxTotalBytes)} MiB total.`
  : 'Folder comparison needs HTTPS or localhost and a browser with folder selection. You can still compare JSON manifests.';
renderControls();
if (new URLSearchParams(location.search).get('example') === '1') {
  void loadExample().then(() => {
    const receipt = get('receipt-results');
    if (location.hash === '#receipt-results' && !receipt.hidden) receipt.scrollIntoView();
  });
}

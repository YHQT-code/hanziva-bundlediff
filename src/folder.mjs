import { parseManifest } from './compare.mjs';

const manifestFormat = 'hanziva-fileledger/v1';
const placeholderHash = '0'.repeat(64);
const mebibyte = 1024 * 1024;

// Web Crypto digests a complete buffer. Keep one file in memory at a time
// and bound the total work requested by each folder selection.
export const folderLimits = Object.freeze({
  maxFiles: 1000,
  maxFileBytes: 32 * mebibyte,
  maxTotalBytes: 256 * mebibyte,
});

function orderByPath(left, right) {
  // Python's FileLedger sorts names by Unicode code point, including emoji.
  const end = Math.min(left.path.length, right.path.length);
  for (let index = 0; index < end;) {
    const first = left.path.codePointAt(index);
    const second = right.path.codePointAt(index);
    if (first !== second) return first - second;
    index += first > 0xffff ? 2 : 1;
  }
  return left.path.length - right.path.length;
}

function manifestJson(files) {
  return JSON.stringify({ format: manifestFormat, files }, null, 2) + '\n';
}

function planFolder(files) {
  if (!files?.length) throw new Error('Choose a folder containing at least one readable file.');
  if (files.length > folderLimits.maxFiles) throw new Error('A folder can contain at most 1,000 files.');

  let root;
  let totalBytes = 0;
  const plan = [];
  for (const file of files) {
    const relative = file?.webkitRelativePath;
    const separator = typeof relative === 'string' ? relative.indexOf('/') : -1;
    const basename = separator < 0 ? '' : relative.slice(0, separator);
    if (!basename || basename === '.' || basename === '..') {
      throw new Error('Choose one folder with browser-provided relative file paths.');
    }
    if (root !== undefined && root !== basename) {
      throw new Error('Choose files from one folder at a time.');
    }
    root = basename;

    const path = relative.slice(separator + 1).normalize('NFC');
    const size = file.size;
    if (!Number.isSafeInteger(size) || size < 0 || typeof file.arrayBuffer !== 'function') {
      throw new Error(`File ${JSON.stringify(path)} cannot be read as a browser file.`);
    }
    if (size > folderLimits.maxFileBytes) {
      throw new Error(`File ${JSON.stringify(path)} exceeds the 32 MiB per-file limit.`);
    }
    totalBytes += size;
    if (totalBytes > folderLimits.maxTotalBytes) {
      throw new Error('The selected folder exceeds the 256 MiB total limit.');
    }
    plan.push({ file, entry: { path, size, sha256: placeholderHash } });
  }

  // Use the same path, alias and schema checks as an imported manifest before
  // opening any file contents. A real digest replaces each placeholder below.
  parseManifest(manifestJson(plan.map(({ entry }) => entry)));
  return plan;
}

export async function manifestFromFolder(files, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  const plan = planFolder(files);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Folder hashing requires a browser on HTTPS or localhost with Web Crypto.');

  const entries = [];
  const total = plan.length;
  onProgress?.({ completed: 0, total });
  for (const { file, entry } of plan) {
    signal?.throwIfAborted();
    let contents;
    try {
      contents = await file.arrayBuffer();
    } catch (error) {
      signal?.throwIfAborted();
      throw new Error(`Could not read ${JSON.stringify(entry.path)} from the selected folder.`, { cause: error });
    }
    signal?.throwIfAborted();
    if (contents.byteLength !== entry.size) {
      throw new Error(`File ${JSON.stringify(entry.path)} changed size while it was being read.`);
    }
    const digest = await subtle.digest('SHA-256', contents);
    signal?.throwIfAborted();
    const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    entries.push({ ...entry, sha256 });
    onProgress?.({ completed: entries.length, total });
  }
  signal?.throwIfAborted();
  return { files: entries.sort(orderByPath) };
}

export function serializeManifest(manifest) {
  const { files } = parseManifest(manifestJson(manifest.files));
  return manifestJson(files.sort(orderByPath));
}

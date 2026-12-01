const MANIFEST_FORMAT = 'hanziva-fileledger/v1';
const SHA256 = /^[0-9a-f]{64}$/;
const RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/u;
const UNSAFE_CHAR = /[<>:"\\|?*\p{Cc}\p{Cs}]/u;
const CHEROKEE = /[\u13a0-\u13f5\u13f8-\u13fd\uab70-\uabbf]/u;
const RECEIPT_PROBLEMS = new Map([
  ['running', ['pending']],
  ['succeeded', []],
  ['failed', ['missing', 'unreadable']],
  ['incomplete', ['missing', 'unreadable']],
]);

function readJson(text, label) {
  if (typeof text !== 'string') throw new Error(`${label} must be JSON text.`);
  const source = text.replace(/^\uFEFF/, '');
  let value;
  try {
    value = JSON.parse(source);
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }

  // JSON.parse silently keeps the last copy of a repeated object key.
  const scopes = [];
  let previous;
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:]/gu)) {
    if (token === '{') scopes.push(new Set());
    if (token === '[') scopes.push(null);
    if (token === '}' || token === ']') scopes.pop();
    if (token === ':') {
      const key = JSON.parse(previous);
      const keys = scopes.at(-1);
      if (keys.has(key)) throw new Error(`${label} repeats JSON key ${JSON.stringify(key)}.`);
      keys.add(key);
    }
    previous = token;
  }
  return value;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasFields(value, fields) {
  return isObject(value) && Object.keys(value).length === fields.length
    && fields.every((field) => Object.hasOwn(value, field));
}

function canonicalPath(path, label) {
  if (typeof path !== 'string') throw new Error(`${label} path must be a string.`);
  const normalized = path.normalize('NFC');
  for (const part of normalized.split('/')) {
    const stem = part.split('.', 1)[0].trimEnd().toUpperCase();
    if (!part || part.endsWith('.') || part.endsWith(' ') || UNSAFE_CHAR.test(part)
        || RESERVED_NAME.test(stem)) {
      throw new Error(`${label} path ${JSON.stringify(path)} is not a portable relative path.`);
    }
  }
  return normalized;
}

function foldName(name) {
  // FileLedger uses Python's casefold(). Fold each character separately to
  // avoid context-sensitive lowercase mappings, using the runtime's Unicode tables.
  let folded = '';
  for (const character of name) {
    if (character === 'ı') folded += character;
    else if (character === 'ẞ') folded += 'ss';
    else {
      const uppercase = character.toUpperCase();
      folded += CHEROKEE.test(character) ? uppercase : uppercase.toLowerCase();
    }
  }
  return folded;
}

function registerPath(paths, path, label, exactDirectories) {
  let parent = '';
  const parts = path.split('/');
  for (const [index, part] of parts.entries()) {
    const key = parent + foldName(part);
    const isFile = index === parts.length - 1;
    const previous = paths.get(key);
    if (previous && (previous.isFile || isFile || (exactDirectories && previous.part !== part))) {
      throw new Error(`${label} repeats or conflicts with path ${JSON.stringify(path)}.`);
    }
    paths.set(key, {part, isFile});
    parent = `${key}/`;
  }
}

function readEvidence(entry, label) {
  const {path, size, sha256} = entry;
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error(`${label} byte size for ${JSON.stringify(path)} must be a nonnegative safe integer.`);
  }
  if (typeof sha256 !== 'string' || sha256.length !== 64 || !SHA256.test(sha256)) {
    throw new Error(`${label} SHA-256 for ${JSON.stringify(path)} must be 64 lowercase hexadecimal characters.`);
  }
  return {path, size, sha256};
}

export function parseManifest(text) {
  const label = 'Manifest';
  const value = readJson(text, label);
  if (!hasFields(value, ['format', 'files']) || value.format !== MANIFEST_FORMAT
      || !Array.isArray(value.files)) {
    throw new Error(`Expected a ${MANIFEST_FORMAT} manifest with a files array.`);
  }
  const paths = new Map();
  const files = value.files.map((entry) => {
    if (!hasFields(entry, ['path', 'size', 'sha256'])) {
      throw new Error('Each manifest file needs path, size, and sha256.');
    }
    const path = canonicalPath(entry.path, label);
    if (path !== entry.path) {
      throw new Error(`Manifest path ${JSON.stringify(entry.path)} must be normalized as Unicode NFC.`);
    }
    registerPath(paths, path, label, true);
    return readEvidence(entry, label);
  });
  return {files};
}

function sameEvidence(left, right) {
  return left.size === right.size && left.sha256 === right.sha256;
}

export function compareManifests(before, after) {
  const previousByPath = new Map(before.files.map((file) => [file.path, file]));
  const currentByPath = new Map(after.files.map((file) => [file.path, file]));
  const paths = [...new Set([...previousByPath.keys(), ...currentByPath.keys()])].sort();
  const counts = {added: 0, removed: 0, modified: 0, unchanged: 0};
  const rows = paths.map((path) => {
    const previous = previousByPath.get(path) ?? null;
    const current = currentByPath.get(path) ?? null;
    let status = 'unchanged';
    if (!previous) status = 'added';
    else if (!current) status = 'removed';
    else if (!sameEvidence(previous, current)) status = 'modified';
    counts[status] += 1;
    return {path, status, before: previous, after: current};
  });
  return {rows, counts};
}

export function parseReceipt(text) {
  const label = 'Receipt';
  const value = readJson(text, label);
  if (!isObject(value) || value.schema_version !== 1 || !RECEIPT_PROBLEMS.has(value.state)
      || !Array.isArray(value.outputs)) {
    throw new Error('Expected a RunReceipt v1 document with a supported state and an outputs array.');
  }
  const allowedProblems = RECEIPT_PROBLEMS.get(value.state);
  const paths = new Map();
  const outputs = value.outputs.map((entry) => {
    if (!isObject(entry)) throw new Error('Each receipt output must be an object.');
    const path = canonicalPath(entry.path, label);
    registerPath(paths, path, label, false);
    if (hasFields(entry, ['path', 'size', 'sha256'])) return readEvidence(entry, label);
    if (hasFields(entry, ['path', 'problem']) && allowedProblems.includes(entry.problem)) {
      return {path: entry.path, problem: entry.problem};
    }
    throw new Error(`Receipt output ${JSON.stringify(entry.path)} needs valid SHA-256 evidence or a supported problem.`);
  });
  return {state: value.state, outputs};
}

export function compareReceipt(receipt, after, prefix = '') {
  const base = prefix === '' ? '' : `${canonicalPath(prefix, 'Receipt prefix')}/`;
  const manifestByPath = new Map(after.files.map((file) => [file.path, file]));
  const counts = {matched: 0, mismatched: 0, missing: 0, unrecorded: 0};
  const rows = [];
  let ignored = 0;
  const outputs = [...receipt.outputs].sort((left, right) => {
    if (left.path === right.path) return 0;
    return left.path < right.path ? -1 : 1;
  });
  for (const output of outputs) {
    const normalized = output.path.normalize('NFC');
    if (!normalized.startsWith(base)) {
      ignored += 1;
      continue;
    }
    const manifestPath = normalized.slice(base.length);
    const file = manifestByPath.get(manifestPath);
    let status = 'matched';
    if (Object.hasOwn(output, 'problem')) status = 'unrecorded';
    else if (!file) status = 'missing';
    else if (!sameEvidence(output, file)) status = 'mismatched';
    counts[status] += 1;
    const row = {path: output.path, manifestPath, status};
    if (status === 'unrecorded') row.problem = output.problem;
    rows.push(row);
  }
  return {rows, counts, ignored};
}

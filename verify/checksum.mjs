export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_CHECKSUM_CHARS = 64 * 1024;

const plainDigest = /^[0-9a-f]{64}$/iu;
const untaggedEntry = /^(\\)?([0-9a-f]{64}) [ *](.+)$/isu;
const taggedEntry = /^(\\)?SHA256 \((.+)\) = ([0-9a-f]{64})$/isu;
const escapes = { '\\': '\\', n: '\n', r: '\r' };

function readEntry(line, lineNumber) {
  const untagged = untaggedEntry.exec(line);
  const tagged = untagged ? null : taggedEntry.exec(line);
  const invalid = () => new Error('Invalid SHA-256 checksum on line ' + lineNumber + '.');
  if (!untagged && !tagged) throw invalid();

  const [escaped, digest, name] = untagged
    ? [untagged[1], untagged[2], untagged[3]]
    : [tagged[1], tagged[3], tagged[2]];
  const filename = escaped ? name.replace(/\\(.?)/gsu, (_, marker) => {
    const value = escapes[marker];
    if (value === undefined) throw invalid();
    return value;
  }) : name;
  if (filename.includes('\0')) throw invalid();
  return { digest: digest.toLowerCase(), filename };
}

export function expectedDigest(text, filename) {
  if (typeof text !== 'string') throw new Error('Paste a SHA-256 checksum or a checksum list.');
  if (text.length > MAX_CHECKSUM_CHARS) throw new Error('The pasted checksum text exceeds 65,536 characters.');

  const source = text.replace(/^\uFEFF/u, '');
  const trimmed = source.trim();
  if (plainDigest.test(trimmed)) return trimmed.toLowerCase();
  if (!trimmed) throw new Error('Paste a SHA-256 checksum or a checksum list.');
  if (typeof filename !== 'string' || filename.length === 0) {
    throw new Error('Choose a file to match against the checksum list.');
  }

  let match;
  const lines = source.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const entry = readEntry(line, index + 1);
    if (entry.filename !== filename && entry.filename !== './' + filename) continue;
    if (match) throw new Error('More than one checksum entry matches the selected filename.');
    match = entry.digest;
  }

  if (!match) throw new Error('No checksum entry matches the selected filename exactly.');
  return match;
}

export async function sha256File(file) {
  const size = file?.size;
  if (!Number.isSafeInteger(size) || size < 0 || typeof file.arrayBuffer !== 'function') {
    throw new Error('Choose a readable file to verify.');
  }
  if (size > MAX_FILE_BYTES) throw new Error('The selected file exceeds the 32 MiB limit.');

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('SHA-256 verification requires Web Crypto on HTTPS or localhost.');

  let contents;
  try {
    contents = await file.arrayBuffer();
  } catch (cause) {
    throw new Error('Could not read the selected file.', { cause });
  }
  if (contents?.byteLength !== size) {
    throw new Error('The selected file changed size while it was being read.');
  }

  const digest = await subtle.digest('SHA-256', contents);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

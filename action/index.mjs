import { appendFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep, win32 } from 'node:path';
import { compareFiles } from '../cli/compare.mjs';

function insideWorkspace(workspace, path) {
  const segment = relative(workspace, path);
  return segment !== '' && segment !== '..' && !segment.startsWith(`..${sep}`)
    && !isAbsolute(segment);
}

async function resolveManifest(workspace, path, label) {
  if (!path || isAbsolute(path) || win32.isAbsolute(path) || /^[a-z]:/i.test(path)) {
    throw new Error(`${label} must name a workspace-relative manifest file.`);
  }

  const candidate = resolve(workspace, path);
  if (!insideWorkspace(workspace, candidate)) {
    throw new Error(`${label} must name a file within the workspace.`);
  }

  const canonical = await realpath(candidate).catch(() => {
    throw new Error(`${label} manifest could not be resolved in the workspace.`);
  });
  if (!insideWorkspace(workspace, canonical)) {
    throw new Error(`${label} manifest resolves outside the workspace.`);
  }
  if (!(await stat(canonical)).isFile()) {
    throw new Error(`${label} manifest must be a regular file.`);
  }
  return canonical;
}

function annotate(level, message) {
  // Escaping for GitHub's workflow-command message field. The title is constant.
  const escaped = message.slice(0, 1000).replaceAll('%', '%25')
    .replaceAll('\r', '%0D').replaceAll('\n', '%0A')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
      `\\u{${character.codePointAt(0).toString(16)}}`);
  process.stdout.write(`::${level} title=BundleDiff::${escaped}\n`);
}

async function run() {
  const env = process.env;
  if (!env.GITHUB_WORKSPACE || !env.GITHUB_OUTPUT) {
    throw new Error('GitHub Actions must provide GITHUB_WORKSPACE and GITHUB_OUTPUT.');
  }

  const policy = (env['INPUT_FAIL-ON-CHANGE'] ?? 'false').trim();
  if (!['true', 'True', 'TRUE', 'false', 'False', 'FALSE'].includes(policy)) {
    throw new Error('fail-on-change must be true or false.');
  }

  const workspace = await realpath(env.GITHUB_WORKSPACE).catch(() => {
    throw new Error('GitHub workspace could not be resolved.');
  });
  const before = await resolveManifest(workspace, env.INPUT_BEFORE, 'Before');
  const after = await resolveManifest(workspace, env.INPUT_AFTER, 'After');
  const { counts: { added, removed, modified, unchanged } } = await compareFiles(before, after).catch((error) => {
    const message = error.message
      .replace(JSON.stringify(before), () => JSON.stringify(env.INPUT_BEFORE))
      .replace(JSON.stringify(after), () => JSON.stringify(env.INPUT_AFTER));
    throw new Error(message);
  });
  const changed = added + removed + modified > 0;
  const outputs = { changed, added, removed, modified, unchanged };
  await appendFile(env.GITHUB_OUTPUT, Object.entries(outputs)
    .map(([key, value]) => `${key}=${value}\n`).join(''), 'utf8');

  const summary = `Files added: ${added}, removed: ${removed}, modified: ${modified}, unchanged: ${unchanged}.`;
  if (changed && policy.toLowerCase() === 'true') {
    throw new Error(summary);
  }
  annotate('notice', summary);
}

try {
  await run();
} catch (error) {
  annotate('error', error instanceof Error ? error.message : 'Manifest comparison failed.');
  process.exitCode = 1;
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('./index.mjs', import.meta.url));

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'bundlediff-action-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const checkout = join(root, 'checkout');
  await mkdir(checkout);
  const output = join(root, 'outputs');

  const files = (paths) => paths.map(([path, content]) => ({
    path, size: 1, sha256: content.repeat(64),
  }));
  const writeManifest = (path, entries) => writeFile(path, JSON.stringify({
    format: 'hanziva-fileledger/v1', files: files(entries),
  }));
  await writeManifest(join(checkout, 'before.json'), [['edited', 'a'], ['keep', 'a'], ['old', 'a']]);
  await writeManifest(join(checkout, 'after.json'), [['edited', 'b'], ['keep', 'a'], ['new', 'b']]);

  async function run(overrides = {}) {
    await writeFile(output, '');
    const result = spawnSync(process.execPath, [entry], {
      encoding: 'utf8',
      cwd: root,
      env: {
        ...process.env,
        GITHUB_WORKSPACE: checkout,
        GITHUB_OUTPUT: output,
        INPUT_BEFORE: 'before.json',
        INPUT_AFTER: 'after.json',
        'INPUT_FAIL-ON-CHANGE': undefined,
        ...overrides,
      },
    });
    if (result.error) throw result.error;
    return { ...result, outputs: await readFile(output, 'utf8') };
  }
  return { root, checkout, run };
}

test('writes primitive counts and only fails policy when changes exist', async (t) => {
  const { run } = await workspace(t);
  const expected = 'changed=true\nadded=1\nremoved=1\nmodified=1\nunchanged=1\n';
  const audited = await run();
  assert.equal(audited.status, 0);
  assert.match(audited.stdout, /^::notice title=BundleDiff::/);
  assert.equal(audited.outputs, expected);

  const strict = await run({ 'INPUT_FAIL-ON-CHANGE': 'true' });
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /^::error title=BundleDiff::/);
  assert.equal(strict.outputs, expected);

  const matched = await run({ INPUT_AFTER: 'before.json', 'INPUT_FAIL-ON-CHANGE': 'true' });
  assert.equal(matched.status, 0);
  assert.equal(matched.outputs, 'changed=false\nadded=0\nremoved=0\nmodified=0\nunchanged=3\n');
});

test('rejects invalid manifests, non-files and links escaping the workspace', async (t) => {
  const { checkout, root, run } = await workspace(t);
  await mkdir(join(checkout, 'folder'));
  await writeFile(join(checkout, 'invalid.json'), '{"literal %0A":1,"literal %0A":2}');

  const invalid = await run({ INPUT_AFTER: 'invalid.json' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /^::error title=BundleDiff::.*%250A/);
  assert.ok(!invalid.stdout.includes(root));
  assert.equal(invalid.outputs, '');

  for (const [path, message] of [['folder', /regular file/], ['../anything.json', /within the workspace/]]) {
    const rejected = await run({ INPUT_AFTER: path });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, message);
    assert.equal(rejected.outputs, '');
  }

  const external = join(root, 'outside');
  await mkdir(external);
  await writeFile(join(external, 'manifest.json'), '{}');
  await symlink(external, join(checkout, 'outside'), 'junction');
  const escaped = await run({ INPUT_AFTER: 'outside/manifest.json' });
  assert.equal(escaped.status, 1);
  assert.match(escaped.stdout, /resolves outside the workspace/);
  assert.equal(escaped.outputs, '');
});

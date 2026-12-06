import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { editorFiles, runtimeFiles } from './fixtures/import-cycles.js';

const execute = promisify(execFile);
const common = fileURLToPath(new URL('../', import.meta.url));
const cyclesCommand = 'node ./node_modules/@active-book/common/scripts/lint-cycles.js';

const createFixture = async (testContext) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'active book cycles-'));
  testContext.after(() => rm(directory, { recursive: true, force: true }));

  return directory;
};

const writeFiles = async (directory, files) => {
  for (const [filename, source] of Object.entries(files)) {
    const target = path.join(directory, filename);
    await mkdir(path.dirname(target), { recursive: true });
    const content = typeof source === 'string' ? source : JSON.stringify(source);
    await writeFile(target, content);
  }
};

const runNpm = (cwd, args) => execute(process.execPath, [process.env.npm_execpath, ...args], { cwd });

const installLocalPackages = (directory) => runNpm(directory, [
  'install',
  '--offline',
  '--no-audit',
  '--no-fund',
  '--ignore-scripts',
]);

const linkCommon = async (directory) => {
  const scope = path.join(directory, 'node_modules', '@active-book');
  await mkdir(scope, { recursive: true });
  await symlink(common, path.join(scope, 'common'), 'junction');
};

const assertCycles = async ({ directory, cycles, files, anchors = cycles.flat() }) => {
  const invocation = runNpm(directory, [
    '--silent',
    'run',
    'lint:cycles',
    '--',
    '--format',
    'json',
  ]);
  await assert.rejects(invocation, (error) => {
    assert.equal(error.code, 1, error.stderr);
    const report = JSON.parse(error.stdout);
    assert.equal(report.number_of_rules, 1);
    assert.equal(report.number_of_files, files);
    const expectedFiles = [...anchors].sort();
    const actualFiles = report.diagnostics.map(({ filename }) => filename.replaceAll('\\', '/')).sort();
    assert.deepEqual(actualFiles, expectedFiles);
    for (const diagnostic of report.diagnostics) {
      assert.equal(diagnostic.code, 'import(no-cycle)');
      assert.equal(diagnostic.severity, 'error');
      assert.equal(diagnostic.message, 'Dependency cycle detected');
      const filename = diagnostic.filename.replaceAll('\\', '/');
      const cycle = cycles.find((entries) => entries.includes(filename));
      const index = cycle.indexOf(filename);
      const expectedPath = [...cycle.slice(index + 1), ...cycle.slice(0, index + 1)];
      const reportedPaths = Array.from(diagnostic.note.matchAll(/^.* \((.+)\)$/gmu), ([, target]) => {
        const relative = path.isAbsolute(target) ? path.relative(directory, target) : target;

        return relative.replaceAll('\\', '/');
      });
      assert.deepEqual(reportedPaths, expectedPath, filename);
    }

    return true;
  });
};

test('lint:cycles reports runtime chains and ignores type-only, external and acyclic paths', async (t) => {
  const directory = await createFixture(t);
  await writeFiles(directory, {
    ...runtimeFiles,
    'package.json': { scripts: { 'lint:cycles': cyclesCommand + ' src' } },
  });
  await linkCommon(directory);
  await assertCycles({
    directory,
    files: 24,
    cycles: [
      ['src/direct/a.ts', 'src/direct/b.ts'],
      [
        'src/indirect/a.ts',
        'src/indirect/b.ts',
        'src/indirect/c.ts',
      ],
      ['src/barrel/a.ts', 'src/barrel/feature/index.ts'],
      ['src/alias/a.ts', 'src/alias/b.ts'],
      [
        'src/mixed/Panel.tsx',
        'src/mixed/Toolbar/index.ts',
        'src/mixed/Toolbar/Nav.tsx',
      ],
    ],
  });
});

test('lint:cycles discovers per-app and inherited test tsconfigs, and follows workspaces', async (t) => {
  const directory = await createFixture(t);
  await writeFiles(directory, {
    ...editorFiles,
    'package.json': {
      private: true,
      workspaces: ['apps/*', 'packages/*'],
      scripts: { 'lint:cycles': cyclesCommand + ' apps packages tests' },
    },
  });
  await installLocalPackages(directory);
  await linkCommon(directory);
  await assertCycles({
    directory,
    files: 16,
    cycles: [
      ['apps/editor/src/components/EditorA.ts', 'apps/editor/src/components/EditorB.ts'],
      ['apps/runtime/src/components/RuntimeA.ts', 'apps/runtime/src/components/RuntimeB.ts'],
      ['apps/editor/src/cross.ts', 'apps/runtime/src/cross.tsx'],
      ['apps/editor/src/linked.ts', 'packages/builder/src/index.ts'],
      ['apps/editor/src/missing-a.ts', 'apps/editor/src/missing-b.ts'],
      ['tests/a.ts', 'tests/b.ts'],
    ],
  });
});

test('lint:cycles follows npm file: links to sibling packages', async (t) => {
  const parent = await createFixture(t);
  const directory = path.join(parent, 'consumer');
  const provider = '@fixture/provider';
  await writeFiles(parent, {
    'consumer/package.json': {
      name: '@fixture/consumer',
      exports: './src/index.ts',
      dependencies: { [provider]: 'file:../provider' },
      scripts: { 'lint:cycles': cyclesCommand + ' src' },
    },
    'consumer/src/index.ts': "import '@fixture/provider';",
    'provider/package.json': { name: provider, exports: './src/index.ts' },
    'provider/src/index.ts': "import '../../consumer/src/index';",
  });
  await installLocalPackages(directory);
  await linkCommon(directory);
  await assertCycles({
    directory,
    files: 1,
    anchors: ['src/index.ts'],
    cycles: [['src/index.ts', '../provider/src/index.ts']],
  });
});

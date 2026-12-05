import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { ESLint } from 'eslint';

import common, { typescriptImportResolvers } from '@active-book/common/eslint';

const fixtures = {
  'direct/a.ts': "import './b.js';\nexport const a = 1;\n",
  'direct/b.ts': "import './a';\nexport const b = 1;\n",
  'indirect/a.ts': "import './b';\nexport const a = 1;\n",
  'indirect/b.ts': "import './c';\nexport const b = 1;\n",
  'indirect/c.ts': "import './a';\nexport const c = 1;\n",
  'barrel/a.ts': "import './feature';\nexport const a = 1;\n",
  'barrel/feature/index.ts': "export { a } from '../a';\n",
  'alias/first.ts': "import '@source/alias/second';\nexport const first = 1;\n",
  'alias/second.ts': "import '@source/alias/first';\nexport const second = 1;\n",
  'mixed/Panel.tsx': "import '@source/mixed/Toolbar';\nexport const Panel = () => <div />;\n",
  'mixed/Toolbar/index.ts': "export * from './Nav';\n",
  'mixed/Toolbar/Nav.tsx': "import '../Panel';\nexport const Nav = () => <div />;\n",
  'acyclic/main.ts': "import '@source/acyclic/leaf';\nexport const main = 1;\n",
  'acyclic/leaf.ts': 'export const leaf = 1;\n',
  'types/a.ts': "import type { B } from './b';\nexport type A = B | string;\n",
  'types/b.ts': "import { type A } from '@source/types/a';\nexport interface B { a: A }\n",
  'types/value.ts': "import { leaf } from './leaf';\nexport const value: number = leaf;\n",
  'types/leaf.ts': "import type { value } from './value';\nexport const leaf: typeof value & number = 1;\n",
  'local/feature/index.ts': "export * from './Screen';\nexport * from './Button';\n",
  'local/feature/Screen.ts': "import '@source/local/feature/Button';\nexport const Screen = 1;\n",
  'local/feature/Button/index.ts': 'export const Button = 1;\n',
  'external/main.ts': "import 'external-loop';\nexport const main = 1;\n",
};

const writeFixture = async (directory, [filename, source]) => {
  const file = path.join(directory, filename);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, source);
};

test('shared ESLint reports runtime cycles across TS, TSX, aliases and local entry points', async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'active-book-import-cycles-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const files = Object.entries(fixtures);
  await Promise.all(files.map(([file, source]) => writeFixture(directory, ['src/' + file, source])));
  await writeFixture(directory, ['package.json', '{"type":"module"}']);
  await writeFixture(directory, ['tsconfig.json', JSON.stringify({
    compilerOptions: { baseUrl: '.', paths: { '@source/*': ['src/*'] } },
    include: ['src'],
  })]);
  // The barrel points back to the consumer, through a dependency under node_modules.
  const externalManifest = '{"type":"module","exports":"./index.js"}';
  await writeFixture(directory, ['node_modules/external-loop/package.json', externalManifest]);
  await writeFixture(directory, ['node_modules/external-loop/index.js', "export * from '../../src/external/main.ts';"]);

  const config = {
    cwd: directory,
    overrideConfigFile: true,
    overrideConfig: [
      ...common,
      {
        files: ['**/*.{ts,tsx}'],
        settings: { 'import-x/resolver-next': typescriptImportResolvers(path.join(directory, 'tsconfig.json')) },
      },
    ],
  };
  const eslint = new ESLint(config);
  const samples = [
    { file: 'direct/a.ts', cycle: /^Dependency cycle detected$/u },
    { file: 'indirect/a.ts', cycle: /^Dependency cycle via "\.\/c:1"$/u },
    { file: 'barrel/a.ts', cycle: /^Dependency cycle detected$/u },
    { file: 'alias/first.ts', cycle: /^Dependency cycle detected$/u },
    { file: 'mixed/Panel.tsx', cycle: /^Dependency cycle via "\.\/Nav:1"$/u },
    { file: 'acyclic/main.ts', cycle: null },
    { file: 'types/a.ts', cycle: null },
    { file: 'types/b.ts', cycle: null },
    { file: 'types/value.ts', cycle: null },
    { file: 'local/feature/Screen.ts', cycle: null },
    { file: 'external/main.ts', cycle: null },
  ];
  const results = await eslint.lintFiles(samples.map(({ file }) => 'src/' + file));
  assert.equal(results.length, samples.length);
  for (const { file, cycle } of samples) {
    const result = results.find(({ filePath }) => filePath === path.join(directory, 'src', file));
    assert.ok(result, file);
    assert.equal(result.fatalErrorCount, 0, file);
    const diagnostics = result.messages.filter(({ ruleId }) => ruleId === 'import-x/no-cycle');
    if (cycle) {
      assert.equal(diagnostics.length, 1, file);
      assert.equal(diagnostics[0].severity, 2, file);
      assert.match(diagnostics[0].message, cycle, file);
    } else {
      assert.deepEqual(diagnostics, [], file);
    }
  }

  const withExternal = new ESLint({
    ...config,
    overrideConfig: [
      ...config.overrideConfig,
      { rules: { 'import-x/no-cycle': ['error', { ignoreExternal: false }] } },
    ],
  });
  const [external] = await withExternal.lintFiles(['src/external/main.ts']);
  const externalDiagnostics = external.messages.filter(({ ruleId }) => ruleId === 'import-x/no-cycle');
  assert.equal(externalDiagnostics.length, 1);
  assert.equal(externalDiagnostics[0].message, 'Dependency cycle detected');
});

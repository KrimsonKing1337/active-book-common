import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ESLint } from 'eslint';

import common from '../../eslint.js';

const createLinter = (fix = false) => new ESLint({
  overrideConfigFile: true,
  overrideConfig: common,
  fix,
});

const linter = createLinter();
const formatter = createLinter(true);

const lint = async (engine, code) => {
  const [result] = await engine.lintText(code + '\n', { filePath: 'example.ts' });

  return result;
};

const hasRule = (result, ruleId) => result.messages.some((message) => {
  return message.ruleId === ruleId;
});

const hasLongImport = (result) => result.messages.some(({ ruleId, messageId }) => {
  return ruleId === 'object-newline/object-newline' && messageId === 'longImport';
});

test('puts type specifiers first while preserving the order within each kind', async () => {
  const code = [
    'import { z, type Zed as Z, a, type Alpha } from \'definitions\';',
    'export const values: [Z, Alpha] = [z, a];',
  ].join('\n');
  const result = await lint(linter, code);

  assert.ok(hasRule(result, 'import-x/order'));
  const fixed = await lint(formatter, code);

  assert.deepEqual(fixed.messages, []);
  assert.match(fixed.output, /type Zed as Z,\n {2}type Alpha,\n {2}z,\n {2}a[,\n]/u);

  const [verification] = await formatter.lintText(fixed.output, { filePath: 'example.ts' });

  assert.equal(verification.output, undefined);
  assert.deepEqual(verification.messages, []);
});

test('leaves mixed re-exports and the ordering of same-kind imports alone', async () => {
  const code = [
    'import { z, a } from \'values\';',
    'import type { Zed, Alpha } from \'definitions\';',
    'export { z as last, type Zed, a as first, type Alpha };',
  ].join('\n');
  const result = await lint(linter, code);

  assert.ok(!hasRule(result, 'import-x/order'));
  assert.ok(hasRule(result, 'object-newline/object-newline'));
  const fixed = await lint(formatter, code);

  assert.match(fixed.output, /z as last,\n {2}type Zed,\n {2}a as first,\n {2}type Alpha[,\n]/u);
  assert.deepEqual(fixed.messages, []);
});

test('allows an import of 120 characters and wraps an import of 121 characters', async () => {
  const prefix = 'import { value } from \'./';
  const suffix = '\';';
  const exactPath = 'a'.repeat(120 - prefix.length - suffix.length);
  const exact = prefix + exactPath + suffix;
  const tooLong = prefix + exactPath + 'a' + suffix;
  const useImport = '\nexport { value };';

  const accepted = await lint(linter, exact + useImport);
  const rejected = await lint(linter, tooLong + useImport);

  assert.deepEqual(accepted.messages, []);
  assert.ok(hasRule(rejected, '@stylistic/max-len'));
  const wrap = rejected.messages.find(({ ruleId, messageId }) => {
    return ruleId === 'object-newline/object-newline' && messageId === 'longImport';
  });
  assert.equal(wrap?.message, 'Imports longer than 120 characters must be split across lines.');

  const fixed = await lint(formatter, tooLong + useImport);

  assert.match(fixed.output, /import \{\n {2}value[,\n]/u);
  assert.deepEqual(fixed.messages, []);
});

test('wraps default, namespace and named imports even when the path is indivisible', async () => {
  const path = './' + 'a'.repeat(128);
  const clauses = [
    'value',
    '* as values',
    '{ value }',
    '{ type Value }',
  ];

  for (const clause of clauses) {
    const code = `import ${clause} from '${path}';`;
    const before = await lint(linter, code);
    const fixed = await lint(formatter, code);
    const pathPrefix = clause.startsWith('{') ? '} from' : '  from';

    assert.ok(hasLongImport(before), clause);
    assert.ok(fixed.output?.includes(`\n${pathPrefix} '${path}';`), clause);
    assert.ok(!hasLongImport(fixed), clause);
    assert.ok(!hasRule(fixed, '@stylistic/max-len'), clause);
  }

  const sideEffect = await lint(linter, `import '${path}';`);
  const ordinaryString = await lint(linter, `export const path = '${path}';`);
  const dynamicImport = await lint(linter, `export const load = () => import('${path}');`);

  assert.deepEqual(sideEffect.messages, []);
  assert.ok(hasRule(ordinaryString, '@stylistic/max-len'));
  assert.ok(hasRule(dynamicImport, '@stylistic/max-len'));
});

test('applies multiline formatting to three specifiers even below 120 characters', async () => {
  const code = [
    'import { x, y, z } from \'values\';',
    'export { x, y, z };',
  ].join('\n');
  const result = await lint(linter, code);

  assert.equal(result.messages.filter(({ ruleId, messageId }) => {
    return ruleId === 'object-newline/object-newline' && messageId === 'multiline';
  }).length, 2);

  const fixed = await lint(formatter, code);

  assert.match(fixed.output, /import \{\n {2}x,\n {2}y,\n {2}z[,\n]/u);
  assert.match(fixed.output, /export \{\n {2}x,\n {2}y,\n {2}z[,\n]/u);
  assert.deepEqual(fixed.messages, []);
});

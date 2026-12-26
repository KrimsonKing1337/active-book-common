import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ESLint } from 'eslint';

import common from '../../eslint.js';

const eslint = new ESLint({
  overrideConfigFile: true,
  overrideConfig: common,
});

test('rejects short, nested and JSX ternary expressions', async () => {
  const cases = [
    { code: 'export const label = ready ? 1 : 2;', count: 1 },
    { code: 'export const label = ready ? (done ? 1 : 2) : 3;', count: 2 },
    { code: 'export const view = <span>{ready ? 1 : 2}</span>;', count: 1 },
    { code: 'export const value = ready ? true : false;', count: 1 },
  ];

  for (const { code, count } of cases) {
    const [result] = await eslint.lintText(code, { filePath: 'example.tsx' });
    const violations = result.messages.filter(({ ruleId }) => ruleId === 'no-ternary');

    assert.equal(violations.length, count, code);
    assert.ok(violations.every(({ severity }) => severity === 2), code);
  }
});

test('accepts explicit branches, conditional types and nullish fallbacks', async () => {
  const code = [
    'export type Unwrap<T> = T extends Promise<infer U> ? U : T;',
    '',
    'export const getWidth = (item?: {',
    '  width: number;',
    '}, useDefault?: boolean) => {',
    '  if (useDefault) {',
    '    return 100;',
    '  }',
    '',
    '  return item?.width ?? 0;',
    '};',
    '',
  ].join('\n');
  const [result] = await eslint.lintText(code, { filePath: 'example.ts' });

  assert.deepEqual(result.messages, []);
});

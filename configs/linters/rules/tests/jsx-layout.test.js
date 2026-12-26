import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ESLint } from 'eslint';
import ts from 'typescript';

import common from '../../eslint.js';

const createLinter = (fix = false) => new ESLint({
  overrideConfigFile: true,
  overrideConfig: common,
  fix,
});

const linter = createLinter();
const formatter = createLinter(true);

const lint = async (engine, code) => {
  const [result] = await engine.lintText(code + '\n', { filePath: 'example.tsx' });

  return result;
};

const getLayoutRules = (result) => {
  return result.messages
    .map(({ ruleId }) => ruleId)
    .filter((ruleId) => ruleId?.startsWith('active-book-jsx/'));
};

const removeJsxParens = (context) => {
  const visit = (node) => {
    if (ts.isParenthesizedExpression(node)) {
      const { expression } = node;
      const isJsx = ts.isJsxElement(expression)
        || ts.isJsxSelfClosingElement(expression)
        || ts.isJsxFragment(expression);

      if (isJsx) {
        return ts.visitNode(expression, visit);
      }
    }

    return ts.visitEachChild(node, visit, context);
  };

  return (source) => ts.visitNode(source, visit);
};

const jsxOutput = (code) => {
  const output = ts.transpileModule(code, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
    transformers: { before: [removeJsxParens] },
  }).outputText;
  const ast = ts.createSourceFile('emit.js', output, ts.ScriptTarget.Latest, true);
  const tokens = [];

  const collect = (node) => {
    const children = node.getChildren(ast);

    if (children.length === 0) {
      tokens.push(node.getText(ast));

      return;
    }

    children.forEach(collect);
  };

  collect(ast);

  return tokens;
};

test('separates JSX children from tags and wraps JSX on the right of &&', async () => {
  const cases = [
    { code: 'export const label = <span>Save</span>;', rule: 'child-boundaries' },
    { code: 'export const label = <>Save</>;', rule: 'child-boundaries' },
    { code: 'export const label = <span>{caption}</span>;', rule: 'child-boundaries' },
    {
      code: 'export const label = <label>\n  State\n  <Select><Item>Yes</Item></Select>\n</label>;',
      rule: 'child-boundaries',
    },
    { code: 'export const view = ready && <Item />;', rule: 'conditional-render' },
    { code: 'export const view = ready && (<Item />);', rule: 'conditional-render' },
    { code: 'export const view = ready && (<>\n  <Item />\n</>);', rule: 'conditional-render' },
  ];

  for (const { code, rule } of cases) {
    const result = await lint(linter, code);

    assert.ok(getLayoutRules(result).includes('active-book-jsx/' + rule), code);
    const fixed = await lint(formatter, code);

    assert.ok(fixed.output, code);
    assert.deepEqual(getLayoutRules(fixed), [], code);
    assert.deepEqual(jsxOutput(fixed.output), jsxOutput(code), code);

    const verification = await formatter.lintText(fixed.output, { filePath: 'example.tsx' });

    assert.equal(verification[0].output, undefined, code);
  }
});

test('accepts formatted JSX, simple ternaries and non-JSX logical expressions', async () => {
  const lines = [
    'export const view = (',
    '  <div>',
    '    {ready && (',
    '      <Item />',
    '    )}',
    '',
    '    <span>',
    '      {ready ? "Yes" : "No"}',
    '    </span>',
    '  </div>',
    ');',
    'export const fallback = ready && value;',
    'export const either = ready || <Item />;',
  ];
  const result = await lint(linter, lines.join('\n'));

  assert.deepEqual(getLayoutRules(result), []);
});

test('preserves significant JSX whitespace, including inside InteractiveText', async () => {
  const cases = [
    'export const view = <span> leading</span>;',
    'export const view = <span>trailing </span>;',
    'export const view = <span> <Icon /> </span>;',
    'export const view = <p>Hello <em>there</em> world</p>;',
    'export const view = <p>Hello <em>\n  there </em> world</p>;',
    'export const view = <pre>\n  Exact spacing </pre>;',
    'export const view = <pre>\n  &emsp;\n</pre>;',
    'export const view = <p>\n  \u2003\n</p>;',
    'export const view = <textarea>  Exact spacing  </textarea>;',
    'export const view = <div style={{ whiteSpace: \'pre-wrap\' }}>\n  Exact spacing </div>;',
    'export const view = <InteractiveText><b>Read</b>{\' \'}<em>on</em>{\' \'}!</InteractiveText>;',
  ];

  for (const code of cases) {
    const result = await lint(formatter, code);

    assert.deepEqual(getLayoutRules(result), [], code);
    assert.deepEqual(jsxOutput(result.output ?? code), jsxOutput(code), code);
  }
});

test('self-closes a tag if its children contain only formatting whitespace', async () => {
  const code = 'export const view = <aside>\n  \n</aside>;';
  const result = await lint(linter, code);

  assert.deepEqual(getLayoutRules(result), ['active-book-jsx/self-closing']);
  const fixed = await lint(formatter, code);

  assert.equal(fixed.output, 'export const view = <aside />;\n');
  assert.deepEqual(jsxOutput(fixed.output), jsxOutput(code));
});

test('reports multiline handlers and leaves direct references and simple wrappers', async () => {
  const code = [
    'export const view = (',
    '  <Button',
    '    onClick={(event) => {',
    '      log(event);',
    '      save();',
    '    }}',
    '  />',
    ');',
  ].join('\n');
  const result = await lint(formatter, code);

  assert.deepEqual(getLayoutRules(result), ['active-book-jsx/inline-handler']);
  assert.equal(result.output, undefined);

  const references = await lint(
    linter,
    'export const view = <Button onClick={save} onFocus={() => highlight(id)} />;',
  );

  assert.deepEqual(getLayoutRules(references), []);
});

test('reports handler order without moving values and respects spread precedence', async () => {
  const reordered = await lint(formatter, 'export const view = <Button onClick={getHandler()} value={read()} />;');

  assert.deepEqual(getLayoutRules(reordered), ['active-book-jsx/handler-group']);
  assert.equal(reordered.output, undefined);

  const spread = await lint(linter, 'export const view = <Button onClick={save} {...overrides} value={read()} />;');

  assert.deepEqual(getLayoutRules(spread), []);
});

test('separates a group of three event props and keeps two adjacent to other props', async () => {
  const code = [
    'export const view = (',
    '  <Button',
    '    id="controls"',
    '    onClick={save}',
    '    onFocus={focus}',
    '    onBlur={blur}',
    '  />',
    ');',
  ].join('\n');
  const result = await lint(linter, code);

  assert.deepEqual(getLayoutRules(result), ['active-book-jsx/handler-group']);
  const fixed = await lint(formatter, code);

  assert.match(fixed.output, /id="controls"\n\n {4}onClick/u);
  assert.deepEqual(getLayoutRules(fixed), []);

  const withTwo = await lint(linter, code.replace('    onBlur={blur}\n', ''));

  assert.deepEqual(getLayoutRules(withTwo), []);
});

test('reuses sibling spacing and closing tag alignment without changing children', async () => {
  const code = [
    'export const view = (',
    '  <div>',
    '    <p>',
    '      Read',
    '    </p>',
    '    <Icon />',
    '   </div>',
    ');',
  ].join('\n');
  const result = await lint(linter, code);

  assert.ok(getLayoutRules(result).includes('active-book-jsx/sibling-spacing'));
  assert.ok(getLayoutRules(result).includes('active-book-jsx/closing-tag-location'));
  const fixed = await lint(formatter, code);

  assert.deepEqual(getLayoutRules(fixed), []);
  assert.deepEqual(jsxOutput(fixed.output), jsxOutput(code));
});

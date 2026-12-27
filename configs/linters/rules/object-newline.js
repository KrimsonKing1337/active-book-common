import { maxCodeLineLength } from '../line-length.js';

export const rule = {
  meta: {
    type: 'layout',
    docs: {
      description: 'Require multiline type bodies, long imports and groups of three or more elements in braces',
    },
    fixable: 'whitespace',
    schema: [],
    messages: {
      multiline: 'Three or more elements must be placed on separate lines.',
      typeMultiline: 'Type members and braces must be placed on separate lines.',
      longImport: `Imports longer than ${maxCodeLineLength} characters must be split across lines.`,
    },
  },

  create(context) {
    const sourceCode = context.sourceCode;

    const reportBoundaries = ({
      node,
      elements,
      opening,
      closing,
      boundaries,
      messageId,
    }) => {
      const violations = boundaries.filter(([before, after]) => {
        return before.loc.end.line === after.loc.start.line;
      });

      if (!violations.length) {
        return;
      }

      const openingLine = sourceCode.lines[opening.loc.start.line - 1];
      const baseIndent = openingLine.match(/^[ \t]*/)[0];

      const existingIndents = elements.map((elementCur) => {
        const line = sourceCode.lines[elementCur.loc.start.line - 1];

        return line.slice(0, elementCur.loc.start.column);
      });

      const existingIndent = existingIndents.find((prefix) => /^[ \t]+$/.test(prefix));
      const elementIndent = existingIndent ?? baseIndent + '  ';

      context.report({
        node,
        messageId,

        fix(fixer) {
          const fixes = [];

          for (const [, after] of violations) {
            const previous = sourceCode.getTokenBefore(after, {
              includeComments: true,
            });

            if (!previous) {
              continue;
            }

            const start = previous.range[1];
            const end = after.range[0];
            const whitespace = sourceCode.text.slice(start, end);

            if (!/^[ \t]*$/.test(whitespace)) {
              continue;
            }

            const indent = after === closing ? baseIndent : elementIndent;

            fixes.push(fixer.replaceTextRange([start, end], '\n' + indent));
          }

          return fixes.length ? fixes : null;
        },
      });
    };

    const check = (node, { elements, messageId = 'multiline' }) => {
      if (messageId === 'multiline' && elements.length < 3) {
        return;
      }

      let opening;
      let closing;

      if (elements.length) {
        const first = elements[0];
        const last = elements.at(-1);

        opening = sourceCode.getTokenBefore(first, {
          filter: (token) => token.value === '{',
        });
        closing = sourceCode.getTokenAfter(last, {
          filter: (token) => token.value === '}',
        });
      } else {
        opening = sourceCode.getFirstToken(node);
        closing = sourceCode.getLastToken(node);
      }

      if (!opening || !closing) {
        return;
      }

      const boundaries = [[opening, elements[0] ?? closing]];

      for (let index = 1; index < elements.length; index++) {
        boundaries.push([elements[index - 1], elements[index]]);
      }

      if (elements.length) {
        boundaries.push([elements.at(-1), closing]);
      }

      reportBoundaries({
        node,
        elements,
        opening,
        closing,
        boundaries,
        messageId,
      });
    };

    const checkMappedType = (node) => {
      const opening = sourceCode.getFirstToken(node);
      const closing = sourceCode.getLastToken(node);

      if (!opening || !closing) {
        return;
      }

      const first = sourceCode.getTokenAfter(opening, { includeComments: true });
      const last = sourceCode.getTokenBefore(closing, { includeComments: true });

      if (!first || !last) {
        return;
      }

      const boundaries = [[opening, first], [last, closing]];

      reportBoundaries({
        node,
        elements: [first],
        opening,
        closing,
        boundaries,
        messageId: 'typeMultiline',
      });
    };

    const checkImport = (node) => {
      const elements = node.specifiers.filter((specifier) => {
        return specifier.type === 'ImportSpecifier';
      });
      const isSingleLine = node.loc.start.line === node.loc.end.line;
      const isLong = isSingleLine && Array.from(sourceCode.getText(node)).length > maxCodeLineLength;

      if (!isLong) {
        check(node, { elements });

        return;
      }

      if (elements.length) {
        check(node, {
          elements,
          messageId: 'longImport',
        });

        return;
      }

      const from = sourceCode.getTokenBefore(node.source);

      if (from?.value !== 'from') {
        return;
      }

      const previous = sourceCode.getTokenBefore(from, { includeComments: true });

      context.report({
        node,
        messageId: 'longImport',
        fix(fixer) {
          return fixer.replaceTextRange([previous.range[1], from.range[0]], '\n');
        },
      });
    };

    return {
      ObjectExpression: (node) => check(node, { elements: node.properties }),
      ObjectPattern: (node) => check(node, { elements: node.properties }),

      ImportDeclaration: checkImport,

      ExportNamedDeclaration: (node) => check(node, { elements: node.specifiers }),

      TSTypeLiteral: (node) => check(node, { elements: node.members, messageId: 'typeMultiline' }),
      TSInterfaceBody: (node) => check(node, { elements: node.body, messageId: 'typeMultiline' }),
      TSMappedType: checkMappedType,
      TSEnumBody: (node) => check(node, { elements: node.members }),
    };
  },
};

export default {
  rules: {
    'object-newline': rule,
  },
};

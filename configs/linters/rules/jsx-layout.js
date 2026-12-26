const isEventProp = (attribute) => {
  return attribute.type === 'JSXAttribute'
    && attribute.name.type === 'JSXIdentifier'
    && /^on[A-Z]/u.test(attribute.name.name);
};

const isJsxParent = (node) => {
  return node?.type === 'JSXElement' || node?.type === 'JSXFragment';
};

const isTextChild = (child) => {
  if (child.type === 'JSXText') {
    // Whitespace on a single line is rendered, while indentation between lines is not.
    return /[^ \t\r\n]/u.test(child.raw) || !/[\r\n]/u.test(child.raw);
  }

  return child.type === 'JSXExpressionContainer'
    && child.expression.type === 'Literal'
    && typeof child.expression.value === 'string';
};

const hasMixedText = (node) => {
  const content = node.children.filter((child) => {
    if (child.type === 'JSXText') {
      return isTextChild(child);
    }

    return child.expression?.type !== 'JSXEmptyExpression';
  });

  return content.some((child, index) => {
    const next = content[index + 1];

    if (!next || child.loc.end.line !== next.loc.start.line || (!isTextChild(child) && !isTextChild(next))) {
      return false;
    }

    const textEndsBeforeNextLine = child.type === 'JSXText' && /[\r\n][ \t]*$/u.test(child.raw);
    const textStartsAfterThisLine = next.type === 'JSXText' && /^[ \t]*[\r\n]/u.test(next.raw);

    return !textEndsBeforeNextLine && !textStartsAfterThisLine;
  });
};

const hasInlineWhitespaceStyle = (node) => {
  return node.openingElement.attributes.some((attribute) => {
    if (attribute.type !== 'JSXAttribute' || attribute.name.name !== 'style') {
      return false;
    }

    const style = attribute.value?.expression;

    return style?.type === 'ObjectExpression' && style.properties.some((property) => {
      const key = property.key?.name ?? property.key?.value;

      return key === 'whiteSpace' || key === 'whiteSpaceCollapse';
    });
  });
};

const preservesWhitespace = (node) => {
  for (let ancestor = node; isJsxParent(ancestor); ancestor = ancestor.parent) {
    const tag = ancestor.openingElement?.name.name;

    if (tag === 'pre' || tag === 'textarea' || hasMixedText(ancestor)) {
      return true;
    }

    if (ancestor.type === 'JSXElement' && hasInlineWhitespaceStyle(ancestor)) {
      return true;
    }
  }

  return false;
};

const getLineIndent = (sourceCode, node) => {
  const line = sourceCode.lines[node.loc.start.line - 1];

  return line.match(/^[ \t]*/u)[0];
};

const childBoundaries = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: { layout: 'Place the opening tag, JSX content and closing tag on separate lines.' },
  },

  create(context) {
    const { sourceCode } = context;

    const check = (node) => {
      const opening = node.openingElement ?? node.openingFragment;
      const closing = node.closingElement ?? node.closingFragment;

      if (!closing || !node.children.length || preservesWhitespace(node)) {
        return;
      }

      const content = sourceCode.text.slice(opening.range[1], closing.range[0]);
      const opensOnSeparateLine = /^[ \t]*(?:\r\n|\n|\r)/u.test(content);
      const closesOnSeparateLine = /(?:\r\n|\n|\r)[ \t]*$/u.test(content);
      const hasLeadingSpace = !opensOnSeparateLine && /^[ \t]/u.test(content);
      const hasTrailingSpace = !closesOnSeparateLine && /[ \t]$/u.test(content);

      if (hasLeadingSpace || hasTrailingSpace || !content.trim()) {
        return;
      }

      if (opensOnSeparateLine && closesOnSeparateLine) {
        return;
      }

      const indent = getLineIndent(sourceCode, opening);

      context.report({
        node,
        messageId: 'layout',
        fix(fixer) {
          const fixes = [];

          if (!opensOnSeparateLine) {
            fixes.push(fixer.insertTextAfter(opening, '\n' + indent + '  '));
          }

          if (!closesOnSeparateLine) {
            fixes.push(fixer.insertTextBefore(closing, '\n' + indent));
          }

          return fixes;
        },
      });
    };

    return {
      JSXElement: check,
      JSXFragment: check,
    };
  },
};

const conditionalRender = {
  meta: {
    type: 'layout',
    fixable: 'code',
    schema: [],
    messages: { layout: 'Wrap the JSX after && in parentheses and put it on separate lines.' },
  },

  create(context) {
    const { sourceCode } = context;

    return {
      LogicalExpression(node) {
        const { right } = node;

        if (node.operator !== '&&' || !isJsxParent(right)) {
          return;
        }

        const before = sourceCode.getTokenBefore(right);
        const after = sourceCode.getTokenAfter(right);
        const hasParens = before?.value === '(' && after?.value === ')';
        const indent = getLineIndent(sourceCode, node);

        if (!hasParens) {
          context.report({
            node: right,
            messageId: 'layout',
            fix(fixer) {
              return [
                fixer.insertTextBefore(right, '(\n' + indent + '  '),
                fixer.insertTextAfter(right, '\n' + indent + ')'),
              ];
            },
          });

          return;
        }

        const needsOpeningLine = before.loc.end.line === right.loc.start.line;
        const needsClosingLine = after.loc.start.line === right.loc.end.line;

        if (!needsOpeningLine && !needsClosingLine) {
          return;
        }

        context.report({
          node: right,
          messageId: 'layout',
          fix(fixer) {
            const fixes = [];

            if (needsOpeningLine) {
              fixes.push(fixer.insertTextBefore(right, '\n' + indent + '  '));
            }

            if (needsClosingLine) {
              fixes.push(fixer.insertTextBefore(after, '\n' + indent));
            }

            return fixes;
          },
        });
      },
    };
  },
};

const inlineHandler = {
  meta: {
    type: 'suggestion',
    schema: [],
    messages: { extract: 'Declare the multiline event handler before the JSX.' },
  },

  create(context) {
    return {
      JSXAttribute(attribute) {
        if (!isEventProp(attribute) || attribute.value?.type !== 'JSXExpressionContainer') {
          return;
        }

        const { expression } = attribute.value;
        const isFunction = expression.type === 'ArrowFunctionExpression' || expression.type === 'FunctionExpression';

        if (isFunction && expression.loc.start.line !== expression.loc.end.line) {
          context.report({ node: expression, messageId: 'extract' });
        }
      },
    };
  },
};

const handlerGroup = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: {
      order: 'Place event props after the other props in the same group.',
      separator: 'Separate three or more event props from the preceding props with a blank line.',
    },
  },

  create(context) {
    const { sourceCode } = context;

    return {
      JSXOpeningElement(node) {
        const { attributes } = node;
        let eventPropSeen = false;

        for (const attribute of attributes) {
          if (attribute.type === 'JSXSpreadAttribute') {
            // Moving props across a spread can change which value wins.
            eventPropSeen = false;
          } else if (isEventProp(attribute)) {
            eventPropSeen = true;
          } else if (eventPropSeen) {
            context.report({ node: attribute, messageId: 'order' });
          }
        }

        let start = attributes.length;

        while (start > 0 && isEventProp(attributes[start - 1])) {
          start--;
        }

        if (start === 0 || attributes.length - start < 3) {
          return;
        }

        const previous = attributes[start - 1];
        const first = attributes[start];
        const gap = sourceCode.text.slice(previous.range[1], first.range[0]);

        if (/\n[ \t\r]*\n/u.test(gap)) {
          return;
        }

        context.report({
          node: first,
          messageId: 'separator',
          fix(fixer) {
            if (!/^\s*$/u.test(gap)) {
              return null;
            }

            const indent = getLineIndent(sourceCode, first);

            return fixer.replaceTextRange([previous.range[1], first.range[0]], '\n\n' + indent);
          },
        });
      },
    };
  },
};

const withoutUnsafeSpacing = (rule, shouldCheck) => {
  return {
    ...rule,
    create(context) {
      const listeners = rule.create(context);

      return Object.fromEntries(Object.entries(listeners).map(([selector, visit]) => {
        const check = (node) => {
          if (shouldCheck(node, context.sourceCode)) {
            visit(node);
          }
        };

        return [selector, check];
      }));
    },
  };
};

export const jsxLayoutRules = (stylisticRules) => {
  return {
    'child-boundaries': childBoundaries,
    'conditional-render': conditionalRender,
    'inline-handler': inlineHandler,
    'handler-group': handlerGroup,
    'closing-tag-location': withoutUnsafeSpacing(stylisticRules['jsx-closing-tag-location'], (node, sourceCode) => {
      const line = sourceCode.lines[node.loc.start.line - 1];
      const isOnOwnLine = /^[ \t]*$/u.test(line.slice(0, node.loc.start.column));

      return isOnOwnLine && !preservesWhitespace(node.parent);
    }),
    'sibling-spacing': withoutUnsafeSpacing(stylisticRules['jsx-newline'], (node) => {
      return node.type === 'Program' || !preservesWhitespace(node.parent);
    }),
    'self-closing': withoutUnsafeSpacing(stylisticRules['jsx-self-closing-comp'], (node) => {
      // The decoded JSXText value can contain a visible space from an entity.
      return node.parent.children.every((child) => {
        return child.type === 'JSXText' && /^[ \t\r\n]*$/u.test(child.raw);
      });
    }),
  };
};

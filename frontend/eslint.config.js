// @ts-check
const tsParser = require('@typescript-eslint/parser');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const prettierPlugin = require('eslint-plugin-prettier');
const prettierConfig = require('eslint-config-prettier');

/**
 * Custom rule: flags literal JSX text strings (hardcoded copy) so that
 * user-facing text goes through the i18n layer instead.
 *
 * Allows:
 *  - whitespace-only text
 *  - punctuation / symbols only (e.g. ":", "—", "•", "(", ")", "/", "…")
 *  - single-character separators and numeric-only text
 *
 * Reports anything that looks like real copy.
 */
const noLiteralJsxStrings = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Disallow hardcoded literal strings in JSX text; use i18n instead.',
    },
    schema: [],
    messages: {
      noLiteral:
        'Hardcoded JSX text "{{text}}" is not allowed. Use the i18n context (t(...)) instead.',
    },
  },
  create(context) {
    // Punctuation, symbols, whitespace and digits only — nothing translatable.
    const allowedPattern = /^[\s\p{P}\p{S}\d]*$/u;

    return {
      JSXText(node) {
        const raw = node.value;
        const trimmed = raw.trim();
        if (trimmed.length === 0) return;
        if (allowedPattern.test(trimmed)) return;
        context.report({
          node,
          messageId: 'noLiteral',
          data: { text: trimmed },
        });
      },
    };
  },
};

/** @type {import('eslint').Linter.FlatConfig[]} */
module.exports = [
  {
    ignores: ['.next/**', 'coverage/**', 'playwright-report/**', 'test-results/**', 'audit-reports/**'],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      prettier: prettierPlugin,
      i18n: {
        rules: {
          'no-literal-jsx-strings': noLiteralJsxStrings,
        },
      },
    },
    rules: {
      ...tsPlugin.configs.recommended.rules,
      ...prettierConfig.rules,
      'prettier/prettier': 'error',
      '@typescript-eslint/no-unused-vars': 'error',
      '@typescript-eslint/no-explicit-any': 'warn',
      'i18n/no-literal-jsx-strings': 'error',
    },
  },
];
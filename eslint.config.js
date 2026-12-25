import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const ENGINE_RULE =
  'src/engine is pure and deterministic. See docs/DESIGN.md sections 5.1 and 5.3.';

export default defineConfig([
  globalIgnores(['dist/', 'test-results/', 'playwright-report/']),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.json', './tsconfig.node.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/engine/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(proto|store|render|ui|app)(/|$)',
              message: `The engine imports no other layer. ${ENGINE_RULE}`,
            },
            {
              regex: '^(three|preact)(/|$)',
              message: `The engine has no display code. ${ENGINE_RULE}`,
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['Date', 'Intl', 'window', 'document'].map((name) => ({ name, message: ENGINE_RULE })),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: ENGINE_RULE },
        { object: 'globalThis', property: 'Date', message: ENGINE_RULE },
      ],
      // no-restricted-imports does not check import() calls.
      'no-restricted-syntax': [
        'error',
        { selector: 'ImportExpression', message: `Use static imports. ${ENGINE_RULE}` },
      ],
    },
  },
]);

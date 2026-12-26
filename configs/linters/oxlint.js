import { defineConfig } from 'oxlint';

// Oxlint 1.96.0 can miss inherited paths if the same nested base config
// also provides include and the entry tsconfig only extends it.
// https://github.com/oxc-project/oxc/issues/25790
// Editor has its own include in tsconfig.test.json and a tsconfig.json in each app.
export default defineConfig({
  plugins: ['import'],
  categories: { correctness: 'off' },
  ignorePatterns: [
    '**/d.ts',
    '**/lib/**',
    '**/dist/**',
    '**/dist-book/**',
    '**/coverage/**',
    '**/test-results/**',
    '**/.active-book-build/**',
    '**/.active-book-temp/**',
  ],
  rules: {
    'import/no-cycle': ['error', { ignoreExternal: true, ignoreTypes: true }],
  },
});

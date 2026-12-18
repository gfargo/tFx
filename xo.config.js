import eslintConfigXoReact from 'eslint-config-xo-react'

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
  {
    ignores: ['dist', '**/*.md', 'spike'],
  },
  ...eslintConfigXoReact({ space: true }),
  {
    // Prettier formats the code (see `yarn lint`), so xo only checks logic.
    prettier: 'compat',
    space: true,
    semicolon: false,
    rules: {
      'unicorn/filename-case': 'off',
      '@stylistic/no-mixed-operators': 'off',
      '@stylistic/jsx-tag-spacing': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/consistent-class-member-order': 'off',
      // Tests are written in src/test and run from dist/test.
      'ava/no-ignored-test-files': 'off',
      // Looks and knobs are fixed lists, so an index is an identity.
      '@eslint-react/no-array-index-key': 'off',
      // Outputs expose their kind and name as plain readonly fields.
      '@typescript-eslint/class-literal-property-style': 'off',
    },
  },
  {
    // Key handling and the mixer loops are long but flat.
    files: ['src/ui/rack.ts', 'src/engine/**', 'src/render.ts'],
    rules: { complexity: ['error', 40] },
  },
  {
    // Frame checks read bits and bytes.
    files: ['src/test/**'],
    rules: {
      'no-bitwise': 'off',
      // Shared fakes live next to the tests; they hold no tests of their own.
      'node-test/no-import-test-files': 'off',
      // Fake terminal streams mirror Node's tty API: isTTY, EventEmitter.
      '@typescript-eslint/naming-convention': 'off',
      'unicorn/prefer-event-target': 'off',
    },
  },
]

export default xoConfig

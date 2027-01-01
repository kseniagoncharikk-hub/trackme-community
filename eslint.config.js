import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// Layer boundaries from CLAUDE.md, enforced so they can't drift silently.
const restrict = (layers, message) => ({
  'no-restricted-imports': [
    'error',
    {
      patterns: layers.map((layer) => ({
        group: [`@/${layer}`, `@/${layer}/*`, `**/${layer}`, `**/${layer}/*`],
        message,
      })),
    },
  ],
})

export default tseslint.config(
  { ignores: ['dist'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strict],
    languageOptions: { ecmaVersion: 2023, globals: globals.browser },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['src/domain/**'],
    rules: restrict(['data', 'stores', 'features', 'ui', 'lib'], 'domain/ must stay pure.'),
  },
  {
    files: ['src/data/**'],
    rules: restrict(['stores', 'features', 'ui'], 'data/ must not depend on UI or state.'),
  },
  {
    files: ['src/stores/**'],
    rules: restrict(['features', 'ui'], 'stores/ must not depend on UI.'),
  },
  {
    files: ['src/features/**', 'src/ui/**', 'src/*.tsx'],
    rules: restrict(['data'], 'UI reaches data only through stores/.'),
  },
)

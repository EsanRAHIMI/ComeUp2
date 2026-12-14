import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'app', 'components', 'hooks', 'services', 'types', 'ios', 'android'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['src/**/*.{ts,tsx}', 'vite.config.ts'],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      // React Compiler advisory added in eslint-plugin-react-hooks v7. It flags the
      // load-on-mount / reset-on-open effects used across the app; those are correct
      // (just an extra render), so it is a warning to fix incrementally, not a build blocker.
      // Rules of Hooks and other correctness rules stay errors.
      'react-hooks/set-state-in-effect': 'warn',
    },
  },
);

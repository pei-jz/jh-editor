import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { aiClientAlias } from './scripts/ai-client-alias.js';
import { jhdocPlugin } from './packages/jhdoc/vite-plugin.js';

export default defineConfig({
  // virtual:jhdoc-bundle / virtual:jhdoc-validators, as in vite.config.js.
  plugins: [jhdocPlugin()],
  // Same as vite.config.js: without ../jh-ai-agent, @jh/ai-client is a stand-in.
  resolve: {
    alias: aiClientAlias(fileURLToPath(new URL('.', import.meta.url))),
  },
  test: {
    environment: 'jsdom',
    // Playwright specs must not be picked up by vitest — they call
    // test.describe() from @playwright/test and abort the whole run
    // (which also broke `--coverage`).
    // .claude/ holds other sessions' git worktrees — whole second copies of
    // this repository. Their tests are not this checkout's, and failed the
    // release build's `npm test` (missing ../jh-ai-agent, their e2e specs).
    exclude: ['node_modules/**', 'dist/**', 'tests/e2e/**', '.claude/**'],

    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'text', 'html'],

      // "Logic" = everything that can be reasoned about without a live DOM
      // tree, a Tauri backend or a CodeMirror instance. Views/editors/UI are
      // driven by real widgets and are covered by the e2e suite instead;
      // holding them to a unit-test threshold would only invite fake tests.
      include: [
        'src/modules/utils/**/*.js',
        'src/modules/core/Store.js',
        'src/modules/core/Session.js',
        'src/modules/core/Panes.js',
        'src/modules/core/ShortcutManager.js',
        'src/modules/core/ShortcutDefinitions.js',
        'src/modules/core/PluginManager.js',
      ],
      exclude: [
        // Thin wrappers over Tauri IPC / Web Worker plumbing: there is no
        // behaviour here that can be observed without a backend or a real
        // Worker, so a unit test could only assert the mock.
        'src/modules/utils/FileSystem.js',
        'src/modules/utils/AsyncParser.js',
        'src/modules/utils/AsyncCsvParser.js',
        'src/modules/utils/AsyncFormatter.js',
        '**/*.worker.js',
      ],

      thresholds: {
        statements: 90,
        branches: 85,
        functions: 90,
        lines: 90,
      },
    },
  },
});

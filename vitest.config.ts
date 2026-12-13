import path from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

// JSX tests render UI. The app review manifest test also needs DOMParser.
const browserTests = ['**/*.{test,spec}.?(c|m)[jt]sx', 'tests/app-review-readiness.test.ts'];

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          exclude: [...configDefaults.exclude, ...browserTests],
          setupFiles: ['./vitest.setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: browserTests,
          setupFiles: ['./vitest.setup.ts', './vitest.dom.setup.ts'],
        },
      },
    ],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});

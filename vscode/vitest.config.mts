import { defineConfig } from 'vitest/config';

// Engine tests only: pure TypeScript, no VS Code. Integration tests run inside VS Code via `npm run test:integration`.
export default defineConfig({
    test: { include: ['test/engine/**/*.test.ts'] },
});

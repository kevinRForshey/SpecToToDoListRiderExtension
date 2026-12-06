import { defineConfig } from '@vscode/test-cli';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Each run gets a throw-away workspace holding a copy of the shared example spec; the tests edit and save it.
const workspace = mkdtempSync(join(tmpdir(), 'spec-todo-'));
cpSync('../spec-fixtures/example.md', join(workspace, 'SPEC.md'));

export default defineConfig({
    files: 'out/test/integration/**/*.test.js',
    workspaceFolder: workspace,
    launchArgs: ['--disable-extensions'],
    mocha: { ui: 'tdd', timeout: 20000 },
});

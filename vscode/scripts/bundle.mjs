// Bundles the extension (Node, CommonJS) and the list webview (browser, IIFE) with esbuild.
// Flags are passed through to both builds: --sourcemap for development, --minify for packaging.
import { execFileSync } from 'node:child_process';

const flags = process.argv.slice(2);
const esbuild = (...args) => execFileSync('npx', ['esbuild', ...args, ...flags], { stdio: 'inherit' });

esbuild('src/extension.ts', '--bundle', '--outfile=dist/extension.js', '--external:vscode', '--format=cjs', '--platform=node', '--target=node20');
esbuild('src/webview/main.ts', '--bundle', '--outfile=dist/webview.js', '--format=iife', '--platform=browser', '--target=es2022');

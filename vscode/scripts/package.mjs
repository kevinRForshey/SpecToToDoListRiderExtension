// Copies the repo's LICENSE and NOTICE next to package.json (vsce bundles them) and builds the .vsix.
import { copyFileSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';

const files = ['LICENSE', 'NOTICE'];
for (const f of files) copyFileSync(`../${f}`, f);
try {
    execSync('npx vsce package --no-dependencies', { stdio: 'inherit' });
} finally {
    for (const f of files) rmSync(f, { force: true });
}

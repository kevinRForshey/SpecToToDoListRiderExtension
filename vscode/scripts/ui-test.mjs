// Automated UI run: starts a real VS Code with this extension on a demo spec, clicks through the list in the
// secondary side bar, checks the spec file changed as expected and saves screenshots (dark and light theme).
//
//   npm run test:ui            watch it run (pauses between steps)
//   UI_TEST_FAST=1 npm run test:ui
//
// Screenshots land in .ui-test/screenshots/. Needs `npm run build` first (the npm script does that).

import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';

const root = resolve(import.meta.dirname, '..');
const work = join(root, '.ui-test');
const shots = join(work, 'screenshots');
const workspace = join(work, 'workspace');
const userData = join(work, 'user-data');
const specPath = join(workspace, 'SPEC.md');
const pauseMs = process.env.UI_TEST_FAST ? 150 : 900;

const SPEC = `# Spec ToDo Demo

## Epic: Checkout
The checkout flow for the web shop. Text like this stays untouched.

### Feature: Payment
- [x] Task: Integrate payment gateway
  - [x] Subtask: Sandbox account
  - [ ] Subtask: Production keys
  - [ ] Subtask: Webhook signature check
- [ ] Bug: Double charge on retry
- [x] Chore: Upgrade the SDK

### Feature: Receipts
- [ ] Story: Customer gets an email receipt
- [ ] Task: PDF invoice template

## Epic: Onboarding

### Feature: Sign-up
- [x] Task: Email and password sign-up
- [x] Task: Verify email address
- [ ] Task: Social login

### [ ] Milestone: Public beta
`;

rmSync(work, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
mkdirSync(workspace, { recursive: true });
mkdirSync(join(userData, 'User'), { recursive: true });
writeFileSync(specPath, SPEC);

const settingsPath = join(userData, 'User', 'settings.json');
const writeSettings = theme => writeFileSync(settingsPath, JSON.stringify({
    'workbench.colorTheme': theme,
    'workbench.startupEditor': 'none',
    'workbench.tips.enabled': false,
    'security.workspace.trust.enabled': false,
    'chat.disableAIFeatures': true,
    'update.mode': 'none',
    'extensions.autoUpdate': false,
    'telemetry.telemetryLevel': 'off',
    'window.commandCenter': false,
    'editor.minimap.enabled': false,
    'window.zoomLevel': 0,
    'git.openRepositoryInParentFolders': 'never',
    'git.enabled': false,
}, null, 2));
writeSettings('Default Dark Modern');

const pause = (ms = pauseMs) => new Promise(r => setTimeout(r, ms));
let step = 0;

console.log('Downloading / locating VS Code…');
const executablePath = await downloadAndUnzipVSCode('stable');

console.log('Starting VS Code…');
const app = await electron.launch({
    executablePath,
    args: [
        workspace, specPath,
        `--extensionDevelopmentPath=${root}`,
        `--user-data-dir=${userData}`,
        `--extensions-dir=${join(work, 'extensions')}`,
        '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--new-window',
    ],
});

let failed = false;
try {
    const win = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.setSize(1440, 900);
        w.center();
    });
    await win.waitForSelector('.monaco-workbench', { timeout: 60_000 });
    await win.waitForSelector('.monaco-editor', { timeout: 30_000 });
    await pause(1500);

    const shoot = async (name, what) => {
        step++;
        const file = `${String(step).padStart(2, '0')}-${name}.png`;
        await win.screenshot({ path: join(shots, file) });
        const bar = win.locator('.part.auxiliarybar');
        if (await bar.isVisible()) await bar.screenshot({ path: join(shots, file.replace('.png', '-panel.png')) });
        console.log(`  ✓ ${what}  →  ${file}`);
    };

    const runCommand = async title => {
        await win.keyboard.press('F1');
        await win.waitForSelector('.quick-input-widget:not([style*="display: none"]) input');
        await win.keyboard.type(title, { delay: 15 });
        await pause(300);
        await win.keyboard.press('Enter');
    };

    // The list lives in a webview: an iframe inside an iframe. Find the frame that holds our app.
    const listFrame = async () => {
        for (let i = 0; i < 100; i++) {
            for (const f of win.frames()) {
                try { if (await f.$('#app .list .row')) return f; } catch { /* frame navigating */ }
            }
            await pause(200);
        }
        throw new Error('the Spec ToDo list webview did not appear');
    };
    const row = (f, title) => f.locator('.row.item', { has: f.locator('.title', { hasText: title }) }).first();

    console.log('Opening the spec as a ToDo list…');
    await runCommand('Spec ToDo: Open as ToDo List');
    let f = await listFrame();
    // Widen the secondary side bar by dragging its edge, as you would by hand.
    const box = await win.locator('.part.auxiliarybar').boundingBox();
    if (box) {
        await win.mouse.move(box.x + 1, box.y + box.height / 2);
        await win.mouse.down();
        await win.mouse.move(box.x - 140, box.y + box.height / 2, { steps: 12 });
        await win.mouse.up();
    }
    await pause();
    await shoot('overview', 'List in the secondary side bar, spec in the editor');

    // 1. Check an item off: one character changes in the buffer and the list shows Unsaved.
    await row(f, 'Production keys').locator('.check').click();
    await f.waitForSelector('.unsaved-bar');
    await pause();
    await shoot('checked', 'Checked "Production keys"; partly done parents update');

    // 2. Hover actions.
    await row(f, 'Double charge on retry').hover();
    await pause();
    await shoot('hover-actions', 'Hover shows add child / rename / go to line / delete');

    // 3. Inline rename with F2.
    await row(f, 'Double charge on retry').click();
    await f.locator('.list').press('F2');
    const input = f.locator('input.inline-input');
    await input.fill('Double charge when the user retries');
    await pause();
    await shoot('rename', 'Inline rename (F2)');
    await input.press('Enter');
    await row(f, 'Double charge when the user retries').waitFor();

    // 4. Kind picker.
    await row(f, 'PDF invoice template').locator('.badge').click();
    await f.waitForSelector('.kind-menu:not([hidden])');
    await pause();
    await shoot('kind-menu', 'Click a badge to change the kind');
    await f.locator('.kind-option', { hasText: 'Chore' }).click();
    await f.locator('.row.k-CHORE', { hasText: 'PDF invoice template' }).waitFor();

    // 5. Inline add child: Enter adds and opens the next row, Esc closes.
    await row(f, 'Customer gets an email receipt').hover();
    await row(f, 'Customer gets an email receipt').locator('.icon-btn[title^="Add child"]').click();
    const add = f.locator('.add-row input.inline-input');
    await add.waitFor();
    await add.fill('Receipt email template');
    await pause();
    await shoot('add-child', 'Inline "add child" row');
    await add.press('Enter');
    await row(f, 'Receipt email template').waitFor();
    await f.locator('.add-row input.inline-input').waitFor();
    await f.locator('.add-row input.inline-input').fill('Send on payment success');
    await f.locator('.add-row input.inline-input').press('Enter');
    await row(f, 'Send on payment success').waitFor();
    await f.locator('.add-row input.inline-input').press('Escape');

    // 6. Filter text.
    await f.locator('.search-input').fill('receipt');
    await pause();
    await shoot('filter', 'Type to filter, matches highlighted');
    await f.locator('.search-input').fill('');

    // 7. Open only, then grouped by kind.
    await f.locator('.seg', { hasText: 'Open' }).click();
    await pause();
    await shoot('open-only', 'Open items only');
    await f.locator('.seg', { hasText: 'All' }).click();
    await f.locator('.icon-btn[title="Group by kind"]').click();
    await f.waitForSelector('.row.group');
    await pause();
    await shoot('by-kind', 'Grouped by kind');
    await f.locator('.icon-btn[title="Show hierarchy"]').click();
    await f.waitForSelector('.row.group', { state: 'detached' });

    // 8. Save and check the file on disk.
    await f.locator('.btn.primary', { hasText: 'Save' }).click();
    await f.waitForSelector('.unsaved-bar', { state: 'detached' });
    const text = readFileSync(specPath, 'utf8');
    assert.match(text, /^ {2}- \[x\] Subtask: Production keys$/m);
    assert.match(text, /^- \[ \] Bug: Double charge when the user retries$/m);
    assert.match(text, /^- \[ \] Chore: PDF invoice template$/m);
    assert.match(text, /^ {2}- \[ \] Task: Receipt email template\n {2}- \[ \] Task: Send on payment success$/m);
    assert.match(text, /The checkout flow for the web shop\. Text like this stays untouched\./);
    console.log('  ✓ Saved; SPEC.md on disk has every change');

    // 9. Light theme.
    writeSettings('Default Light Modern');
    await pause(2000);
    f = await listFrame();
    await shoot('light-theme', 'Same list in the light theme');

    // 10. Everything done.
    for (const title of ['Webhook signature check', 'Double charge when the user retries', 'Customer gets an email receipt',
        'PDF invoice template', 'Social login', 'Public beta']) {
        await row(f, title).locator('.check').click();
        await pause(120);
    }
    await f.waitForSelector('.progress.complete');
    await pause();
    await shoot('all-done', 'All done');

    console.log('\nUI test passed.');
} catch (e) {
    failed = true;
    console.error('\nUI test FAILED:', e);
    try { await (await app.firstWindow()).screenshot({ path: join(shots, 'failure.png') }); } catch { /* window gone */ }
} finally {
    if (!process.env.UI_TEST_KEEP_OPEN) await app.close();
}
console.log(`Screenshots: ${shots}`);
process.exit(failed ? 1 : 0);

import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { outline, parse, SpecItem } from '../../src/engine';
import type { SpecTodoApi } from '../../src/extension';
import type { ItemNode, ListNode } from '../../src/specListModel';

// The example spec (spec-fixtures/example.md, copied into the test workspace by .vscode-test.mjs).
const EXAMPLE = [
    '# Product Spec', '', '## Epic: Checkout', 'Some description that is preserved.', '',
    '### Feature: Payment', '- [x] Task: Integrate gateway', '  - [x] Sandbox account', '  - [ ] Production keys',
    '- [ ] Bug: Double charge on retry', '', '### [ ] Feature: Receipts', '',
].join('\n');

suite('Spec ToDo List', () => {
    let api: SpecTodoApi;
    let uri: vscode.Uri;
    let doc: vscode.TextDocument;

    const read = async () => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    const find = (title: string): SpecItem => {
        const item = api.session.model!.allItems().find(i => i.title === title);
        assert.ok(item, `no item "${title}"`);
        return item;
    };
    const nodeOf = (title: string): ItemNode => {
        const node = api.list.nodeFor(find(title));
        assert.ok(node, `"${title}" is not in the tree`);
        return node;
    };
    const titles = (nodes: ListNode[]): string[] => nodes.map(n => (n.type === 'item' ? n.item.title : n.kind.pluralName));

    suiteSetup(async () => {
        const ext = vscode.extensions.getExtension<SpecTodoApi>('kodewithkevin.spec-todo-list');
        assert.ok(ext, 'extension not found');
        api = await ext.activate();
        uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'SPEC.md');
    });

    setup(async () => {
        // Reset the spec on disk and in any open buffer, with auto-save off.
        await vscode.workspace.getConfiguration('specTodo').update('autoSave', false, vscode.ConfigurationTarget.Workspace);
        await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(EXAMPLE));
        doc = await vscode.workspace.openTextDocument(uri);
        if (doc.getText() !== EXAMPLE) {
            const edit = new vscode.WorkspaceEdit();
            edit.replace(uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), EXAMPLE);
            await vscode.workspace.applyEdit(edit);
        }
        if (doc.isDirty) await doc.save();
        await vscode.commands.executeCommand('specTodo.openSpec', uri);
        await vscode.commands.executeCommand('specTodo.filterAll');
        await vscode.commands.executeCommand('specTodo.showHierarchy');
    });

    test('AC-1: the example shows Epic ▸ Feature ▸ Task ▸ subtasks', () => {
        const roots = api.list.getChildren();
        assert.deepStrictEqual(titles(roots), ['Product Spec']);
        const epic = api.list.getChildren(roots[0])[0] as ItemNode;
        assert.strictEqual(epic.item.kind.name, 'EPIC');
        const feature = api.list.getChildren(epic)[0] as ItemNode;
        assert.strictEqual(feature.item.kind.name, 'FEATURE');
        assert.deepStrictEqual(titles(api.list.getChildren(feature)), ['Integrate gateway', 'Double charge on retry']);
        const task = api.list.getChildren(feature)[0];
        assert.deepStrictEqual(titles(api.list.getChildren(task)), ['Sandbox account', 'Production keys']);
    });

    test('AC-2: checking "Production keys" and saving changes exactly one character', async () => {
        const before = await read();
        await api.session.mutate(e => e.setChecked(find('Production keys'), true));
        assert.ok(doc.isDirty, 'the change is pending in the buffer');
        await vscode.commands.executeCommand('specTodo.save');
        const after = await read();
        assert.strictEqual(after.length, before.length);
        const diffs = [...after].filter((c, i) => c !== before[i]);
        assert.deepStrictEqual(diffs, ['x']);
    });

    test('AC-3: unchecking "Integrate gateway" unchecks it and its subtasks', async () => {
        await api.session.mutate(e => e.setChecked(find('Integrate gateway'), false));
        await vscode.commands.executeCommand('specTodo.save');
        const text = await read();
        assert.match(text, /- \[ \] Task: Integrate gateway/);
        assert.match(text, / {2}- \[ \] Sandbox account/);
        assert.match(text, / {2}- \[ \] Production keys/);
    });

    test('AC-4: rename, delete, add and move then save re-parses to the tree shown', async () => {
        await api.session.mutate(e => e.rename(find('Sandbox account'), 'Test account'));
        await api.session.mutate(e => e.delete(find('Double charge on retry')));
        await api.session.mutate(e => e.addChild(find('Receipts'), 'Email receipt', find('Receipts').kind, false));
        await api.session.mutate(e => e.move(find('Production keys'), true));
        const shown = outline(api.session.model!);
        await vscode.commands.executeCommand('specTodo.save');
        assert.strictEqual(outline(parse(await read())), shown);
        assert.match(await read(), /Some description that is preserved\./);
    });

    test('AC-5: an edit from the tree is undone with a single Undo', async () => {
        await vscode.window.showTextDocument(doc);
        await api.session.mutate(e => e.setChecked(find('Integrate gateway'), false));
        assert.notStrictEqual(doc.getText(), EXAMPLE);
        await vscode.commands.executeCommand('undo');
        assert.strictEqual(doc.getText(), EXAMPLE);
        assert.strictEqual(find('Sandbox account').checked, true, 'the tree follows the undo');
    });

    test('AC-6: typing in the editor updates the tree', async () => {
        const editor = await vscode.window.showTextDocument(doc);
        const line = doc.lineAt(9); // "- [ ] Bug: Double charge on retry"
        await editor.edit(b => b.replace(new vscode.Range(line.range.start.translate(0, 3), line.range.start.translate(0, 4)), 'x'));
        assert.strictEqual(find('Double charge on retry').checked, true);
        assert.strictEqual(nodeOf('Double charge on retry').item.checked, true);
    });

    test('auto-save writes each change to disk', async () => {
        await vscode.workspace.getConfiguration('specTodo').update('autoSave', true, vscode.ConfigurationTarget.Workspace);
        await api.session.mutate(e => e.setChecked(find('Receipts'), true));
        assert.strictEqual(doc.isDirty, false);
        assert.match(await read(), /### \[x\] Feature: Receipts/);
    });

    test('revert discards unsaved changes', async () => {
        await api.session.mutate(e => e.delete(find('Receipts')));
        assert.ok(doc.isDirty);
        await api.session.revert();
        assert.strictEqual(doc.getText(), EXAMPLE);
        assert.strictEqual(doc.isDirty, false);
        find('Receipts');
    });

    test('filter and group by kind', async () => {
        await vscode.commands.executeCommand('specTodo.filterDone');
        assert.ok(api.list.nodeFor(find('Sandbox account')));
        assert.strictEqual(api.list.nodeFor(find('Production keys')), undefined);
        await vscode.commands.executeCommand('specTodo.filterAll');
        await vscode.commands.executeCommand('specTodo.groupByKind');
        assert.deepStrictEqual(titles(api.list.getChildren()), ['Epics', 'Features', 'Tasks', 'Subtasks', 'Bugs']);
    });

    test('the webview gets progress, item status and move flags', async () => {
        await vscode.commands.executeCommand('specTodo.showHierarchy');
        const state = api.viewState();
        assert.strictEqual(state.hasSpec, true);
        assert.strictEqual(state.fileName, 'SPEC.md');
        assert.deepStrictEqual([state.done, state.total], [2, 5]);
        const feature = state.roots[0].children[0].children[0];
        assert.ok(feature.type === 'item');
        assert.strictEqual(feature.status, 'partial');
        assert.deepStrictEqual([feature.done, feature.total], [2, 4]);
        const [task, bug] = feature.children;
        assert.strictEqual(task.status, 'partial');
        assert.strictEqual(task.canMoveUp, false);
        assert.strictEqual(bug.canMoveUp, true);
        assert.strictEqual(bug.line, 10);
    });

    test('commands accept a right-clicked row (data-vscode-context)', async () => {
        const id = nodeOf('Production keys').id;
        await vscode.commands.executeCommand('specTodo.markDone', { webviewSection: 'item', itemId: id });
        assert.strictEqual(find('Production keys').checked, true);
        assert.strictEqual(find('Integrate gateway').checked, true);
    });

    test('a stale tree element is not edited', async () => {
        const stale = find('Production keys');
        const editor = await vscode.window.showTextDocument(doc);
        await editor.edit(b => b.insert(new vscode.Position(0, 0), 'x'));
        assert.strictEqual(api.session.owns(stale), false);
        const before = doc.getText();
        await api.session.mutate(e => e.setChecked(stale, true));
        assert.strictEqual(doc.getText(), before);
    });
});

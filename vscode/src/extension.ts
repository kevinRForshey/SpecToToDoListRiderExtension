import * as vscode from 'vscode';
import { ItemKind, lineOf, SpecEditor, SpecItem, Status } from './engine';
import { askChildStyle, askKind, askTitle, childKindFor } from './prompts';
import { isSpecFile, SpecSession } from './specSession';
import { ItemFilter, ItemNode, SpecTreeProvider, TreeNode, ViewMode } from './specTreeProvider';

export const VIEW_ID = 'specTodo.tree';

/** What `activate` returns; the integration tests drive the extension through it. */
export interface SpecTodoApi {
    readonly session: SpecSession;
    readonly provider: SpecTreeProvider;
    readonly view: vscode.TreeView<TreeNode>;
}

export async function activate(context: vscode.ExtensionContext): Promise<SpecTodoApi> {
    const state = context.workspaceState;
    const settings = () => ({
        filter: state.get<ItemFilter>('specTodo.filter', 'all'),
        viewMode: state.get<ViewMode>('specTodo.viewMode', 'hierarchy'),
    });

    const session = new SpecSession(state);
    const provider = new SpecTreeProvider(() => session.model, settings);
    const view = vscode.window.createTreeView(VIEW_ID, {
        treeDataProvider: provider,
        showCollapseAll: true,
        canSelectMany: false,
        manageCheckboxStateManually: true, // FR-15 applies a group's state to its descendants itself
    });
    context.subscriptions.push(session, provider, view, vscode.window.registerFileDecorationProvider(provider));

    const setContext = (key: string, value: unknown) => vscode.commands.executeCommand('setContext', key, value);

    /** Header (FR-11), dirty marker (FR-22), empty-state message and the context keys menus depend on. */
    const update = () => {
        provider.refresh();
        const model = session.model;
        const { filter, viewMode } = settings();
        const parts: string[] = [];
        if (session.uri) parts.push((session.isDirty ? '● ' : '') + session.uri.path.split('/').pop());
        if (model) {
            const [done, total] = model.progress();
            parts.push(`${done} of ${total} done (${total === 0 ? 0 : Math.floor((done * 100) / total)}%)`);
        }
        if (filter !== 'all') parts.push(filter === 'open' ? 'open only' : 'done only');
        view.description = parts.join(' · ');
        view.message = session.error
            ?? (model && provider.isEmpty ? (filter === 'all' ? 'This spec has no headings or task-list items.' : 'No items match the filter.') : undefined);
        void setContext('specTodo.hasSpec', session.uri !== undefined);
        void setContext('specTodo.dirty', session.isDirty);
        void setContext('specTodo.filter', filter);
        void setContext('specTodo.viewMode', viewMode);
    };
    context.subscriptions.push(session.onDidChange(update));

    const target = (node?: TreeNode): ItemNode | undefined => {
        const n = node ?? view.selection[0];
        return n?.type === 'item' && session.owns(n.item) ? n : undefined;
    };

    /** Selects the item that will be on `line` once the edit has re-parsed. */
    const selectLine = async (line: number) => {
        const item = session.model?.allItems().find(i => i.sourceLine === line);
        const node = item && provider.nodeFor(item);
        if (node) await view.reveal(node, { select: true, focus: true, expand: true });
    };

    /** Runs an edit that creates an item, then selects the new item. */
    const create = async (op: Parameters<SpecSession['mutate']>[0]) => {
        let line = -1;
        await session.mutate((e, model) => {
            const created = op(e, model);
            if (created instanceof SpecItem) line = lineOf(model, created);
            return created;
        });
        if (line >= 0) await selectLine(line);
    };

    const setDone = (node: TreeNode | undefined, done: boolean) => {
        const t = target(node);
        if (t) void session.mutate(e => e.setChecked(t.item, done));
    };

    const command = (id: string, run: (...args: any[]) => unknown) =>
        context.subscriptions.push(vscode.commands.registerCommand(id, run));

    // ---------------------------------------------------------------- loading (FR-1..FR-3)

    const openSpec = async (uri: vscode.Uri) => {
        await session.open(uri);
        await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    };

    command('specTodo.chooseSpec', async () => {
        const picked = await vscode.window.showOpenDialog({
            title: 'Choose Spec', canSelectMany: false, filters: { Markdown: ['md', 'markdown'] },
            defaultUri: session.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri,
        });
        if (picked?.[0]) await openSpec(picked[0]);
    });

    command('specTodo.openSpec', async (uri?: vscode.Uri) => {
        const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
        if (target && isSpecFile(target)) await openSpec(target);
        else await vscode.commands.executeCommand('specTodo.chooseSpec');
    });

    command('specTodo.reload', () => session.load());

    // ---------------------------------------------------------------- viewing (FR-7, FR-10, FR-12, FR-13)

    const setSetting = async (key: string, value: string) => { await state.update(key, value); update(); };
    command('specTodo.filterAll', () => setSetting('specTodo.filter', 'all'));
    command('specTodo.filterOpen', () => setSetting('specTodo.filter', 'open'));
    command('specTodo.filterDone', () => setSetting('specTodo.filter', 'done'));
    command('specTodo.groupByKind', () => setSetting('specTodo.viewMode', 'byKind'));
    command('specTodo.showHierarchy', () => setSetting('specTodo.viewMode', 'hierarchy'));
    command('specTodo.expandAll', () => provider.expandAll());

    command('specTodo.reveal', async (node?: TreeNode) => {
        const t = target(node);
        if (!t || !session.uri || t.item.sourceLine < 0) return;
        const pos = new vscode.Position(t.item.sourceLine, 0);
        await vscode.window.showTextDocument(session.uri, { selection: new vscode.Range(pos, pos), preserveFocus: node !== undefined, preview: true });
    });

    // ---------------------------------------------------------------- checking off (FR-14..FR-16b)

    context.subscriptions.push(view.onDidChangeCheckboxState(e => {
        void session.mutate(editor => {
            let changed = false;
            for (const [node, state] of e.items) {
                if (node.type === 'item') changed = editor.setChecked(node.item, state === vscode.TreeItemCheckboxState.Checked) || changed;
            }
            return changed;
        }).then(() => provider.refresh()); // re-sync checkboxes VS Code flipped optimistically, also when nothing changed
    }));
    command('specTodo.markDone', (node?: TreeNode) => setDone(node, true));
    command('specTodo.markNotDone', (node?: TreeNode) => setDone(node, false));
    command('specTodo.toggle', (node?: TreeNode) => {
        const t = target(node);
        if (t) setDone(t, t.item.status !== Status.DONE);
    });

    // ---------------------------------------------------------------- editing (FR-17..FR-21a)

    command('specTodo.addItem', async (node?: TreeNode) => { // FR-17
        const anchor = target(node)?.item ?? null;
        const headingSiblings = anchor ? anchor.isHeading : session.model?.root.childItems.some(i => i.isHeading) === true;
        const title = await askTitle('Add Item');
        if (!title) return;
        const kind = await askKind('Add Item: kind', anchor?.kind ?? (headingSiblings ? ItemKind.SECTION : ItemKind.TASK), headingSiblings);
        if (!kind) return;
        await create(e => e.addSibling(anchor, title, kind));
    });

    command('specTodo.addChild', async (node?: TreeNode) => { // FR-18
        const parent = target(node)?.item;
        if (!parent) return;
        let asHeading = false;
        if (parent.isHeading && parent.style.type === 'heading' && parent.style.level < 6) {
            const choice = await askChildStyle(`Add Child to "${parent.title}"`, parent.kind === ItemKind.EPIC);
            if (choice === undefined) return;
            asHeading = choice;
        }
        const title = await askTitle(`Add Child to "${parent.title}"`);
        if (!title) return;
        const kind = await askKind(`Add Child to "${parent.title}": kind`, childKindFor(parent.kind, parent.isCheckbox), false);
        if (!kind) return;
        await create(e => e.addChild(parent, title, kind, asHeading));
    });

    command('specTodo.edit', async (node?: TreeNode) => { // FR-19
        const item = target(node)?.item;
        if (!item) return;
        const title = await askTitle('Edit Item', item.title);
        if (!title) return;
        const kind = await askKind('Edit Item: kind', item.kind, item.isHeading);
        if (!kind) return;
        await session.mutate(e => { const renamed = e.rename(item, title); return e.setKind(item, kind) || renamed; });
    });

    command('specTodo.delete', async (node?: TreeNode) => { // FR-20
        const item = target(node)?.item;
        if (!item) return;
        const n = [...item.descendants()].length;
        const detail = n > 0 ? ` and its ${n} child item${n === 1 ? '' : 's'}` : '';
        const ok = await vscode.window.showWarningMessage(`Delete "${item.title}"${detail}?`, { modal: true }, 'Delete');
        if (ok === 'Delete') await session.mutate(e => e.delete(item));
    });

    const structural = (id: string, op: (e: SpecEditor, item: SpecItem) => boolean) =>
        command(id, async (node?: TreeNode) => {
            const t = target(node);
            if (!t) return;
            let line = -1;
            await session.mutate((e, model) => {
                const changed = op(e, t.item);
                if (changed) line = lineOf(model, t.item);
                return changed;
            });
            if (line >= 0) await selectLine(line);
        });
    structural('specTodo.moveUp', (e, i) => e.move(i, true));
    structural('specTodo.moveDown', (e, i) => e.move(i, false));
    structural('specTodo.indent', (e, i) => e.indent(i));
    structural('specTodo.outdent', (e, i) => e.outdent(i));

    // ---------------------------------------------------------------- saving (FR-23..FR-27)

    command('specTodo.save', () => session.save());
    command('specTodo.revert', async () => {
        if (!session.isDirty) return;
        const ok = await vscode.window.showWarningMessage('Discard all unsaved changes to the spec?', { modal: true }, 'Discard');
        if (ok === 'Discard') await session.revert();
    });
    const setAutoSave = (on: boolean) =>
        vscode.workspace.getConfiguration('specTodo').update('autoSave', on, vscode.ConfigurationTarget.Workspace);
    command('specTodo.enableAutoSave', async () => { await setAutoSave(true); await session.save(); });
    command('specTodo.disableAutoSave', () => setAutoSave(false));

    update();
    await session.restore();
    return { session, provider, view };
}

export function deactivate(): void {}

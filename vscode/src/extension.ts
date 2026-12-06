import * as vscode from 'vscode';
import { ItemKind, lineOf, SpecEditor, SpecItem, Status } from './engine';
import { isSpecFile, SpecSession } from './specSession';
import { defaultChildKind, ItemFilter, ItemNode, SpecListModel, ViewMode } from './specListModel';
import { SpecListView } from './specListView';
import { AddRequest, FromWebview, MoveDirection, ViewState, WEBVIEW_COMMANDS } from './webview/protocol';

export const VIEW_ID = SpecListView.viewType;

/** What `activate` returns; the integration tests drive the extension through it. */
export interface SpecTodoApi {
    readonly session: SpecSession;
    readonly list: SpecListModel;
    readonly view: SpecListView;
    /** The state last built for the webview. */
    viewState(): ViewState;
}

/**
 * How commands name the item they act on: a list node, the `data-vscode-context` of a right-clicked row
 * (`{ itemId }`), an id, or nothing (the selected item).
 */
type ItemRef = ItemNode | { readonly itemId?: unknown } | string | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<SpecTodoApi> {
    const state = context.workspaceState;
    const settings = () => ({
        filter: state.get<ItemFilter>('specTodo.filter', 'all'),
        viewMode: state.get<ViewMode>('specTodo.viewMode', 'hierarchy'),
    });
    const autoSave = () => vscode.workspace.getConfiguration('specTodo').get<boolean>('autoSave') === true;

    const session = new SpecSession(state);
    const list = new SpecListModel(() => session.model, settings);
    let selectedId: string | null = null;

    const viewState = (): ViewState => {
        const model = session.model;
        const { filter, viewMode } = settings();
        const [done, total] = model?.progress() ?? [0, 0];
        const active = vscode.window.activeTextEditor?.document.uri;
        return {
            hasSpec: session.uri !== undefined,
            fileName: session.uri?.path.split('/').pop(),
            relativePath: session.uri && vscode.workspace.asRelativePath(session.uri),
            dirty: session.isDirty,
            autoSave: autoSave(),
            error: session.error,
            done, total, filter, viewMode,
            activeMarkdown: active && isSpecFile(active) ? active.path.split('/').pop() : undefined,
            kinds: ItemKind.entries.map(k => ({ name: k.name, label: k.displayName })),
            roots: list.toView(),
        };
    };

    const view = new SpecListView(context.extensionUri, viewState);
    context.subscriptions.push(
        session, view,
        vscode.window.registerWebviewViewProvider(SpecListView.viewType, view),
    );

    const setContext = (key: string, value: unknown) => vscode.commands.executeCommand('setContext', key, value);

    /** Rebuilds the list, pushes it to the webview and updates the context keys menus depend on. */
    const update = () => {
        list.refresh();
        view.update();
        const { filter, viewMode } = settings();
        void setContext('specTodo.hasSpec', session.uri !== undefined);
        void setContext('specTodo.dirty', session.isDirty);
        void setContext('specTodo.filter', filter);
        void setContext('specTodo.viewMode', viewMode);
    };
    context.subscriptions.push(
        session.onDidChange(update),
        vscode.window.onDidChangeActiveTextEditor(() => { if (!session.uri) view.update(); }),
        vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('specTodo.autoSave')) view.update(); }),
    );

    const target = (ref?: ItemRef): ItemNode | undefined => {
        let id: unknown = selectedId;
        if (typeof ref === 'string') id = ref;
        else if (ref && 'type' in ref && ref.type === 'item') return session.owns(ref.item) ? ref : undefined;
        else if (ref && 'itemId' in ref) id = ref.itemId;
        const node = typeof id === 'string' ? list.nodeById(id) : undefined;
        return node?.type === 'item' && session.owns(node.item) ? node : undefined;
    };

    /** Selects the item that will be on `line` once the edit has re-parsed. */
    const selectLine = (line: number) => {
        const item = session.model?.allItems().find(i => i.sourceLine === line);
        const node = item && list.nodeFor(item);
        if (node) { selectedId = node.id; view.post({ type: 'select', id: node.id }); }
    };

    /** Runs an edit that creates an item, then selects the new item. */
    const create = async (op: Parameters<SpecSession['mutate']>[0]) => {
        let line = -1;
        await session.mutate((e, model) => {
            const created = op(e, model);
            if (created instanceof SpecItem) line = lineOf(model, created);
            return created;
        });
        if (line >= 0) selectLine(line);
    };

    const setDone = (ref: ItemRef, done: boolean) => {
        const t = target(ref);
        return t ? session.mutate(e => e.setChecked(t.item, done)) : undefined;
    };

    const command = (id: string, run: (...args: any[]) => unknown) =>
        context.subscriptions.push(vscode.commands.registerCommand(id, run));

    // ---------------------------------------------------------------- loading (FR-1..FR-3)

    const openSpec = async (uri: vscode.Uri) => {
        await session.open(uri);
        await view.show();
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
    command('specTodo.expandAll', () => view.post({ type: 'expandAll' }));
    command('specTodo.collapseAll', () => view.post({ type: 'collapseAll' }));
    command('specTodo.find', async () => { await view.show(); view.post({ type: 'focusSearch' }); });

    // FR-12: the list never opens the spec by itself; Go to Line does, on request.
    command('specTodo.reveal', async (ref?: ItemRef) => {
        const t = target(ref);
        if (!t || !session.uri || t.item.sourceLine < 0) return;
        const pos = new vscode.Position(t.item.sourceLine, 0);
        await vscode.window.showTextDocument(session.uri, { selection: new vscode.Range(pos, pos), preview: true });
    });

    // ---------------------------------------------------------------- checking off (FR-14..FR-16b)

    command('specTodo.markDone', (ref?: ItemRef) => setDone(ref, true));
    command('specTodo.markNotDone', (ref?: ItemRef) => setDone(ref, false));
    command('specTodo.toggle', (ref?: ItemRef) => {
        const t = target(ref);
        return t ? setDone(t, t.item.status !== Status.DONE) : undefined;
    });

    // ---------------------------------------------------------------- editing (FR-17..FR-21a)

    /** Opens the inline "new item" row in the list, with the kind and style the Rider plugin would default to. */
    const beginAdd = async (anchor: ItemNode | undefined, asChild: boolean) => {
        if (!session.model) return;
        let request: AddRequest;
        if (asChild) {
            if (!anchor) return;
            const parent = anchor.item;
            const headingChoice = parent.isHeading && parent.style.type === 'heading' && parent.style.level < 6;
            request = {
                anchorId: anchor.id, asChild: true,
                kind: defaultChildKind(parent.kind, parent.isCheckbox).name,
                allowSection: headingChoice,
                asHeading: headingChoice ? parent.kind === ItemKind.EPIC : null,
            };
        } else {
            const headingSiblings = anchor ? anchor.item.isHeading : session.model.root.childItems.some(i => i.isHeading);
            request = {
                anchorId: anchor?.id ?? null, asChild: false,
                kind: (anchor?.item.kind ?? (headingSiblings ? ItemKind.SECTION : ItemKind.TASK)).name,
                allowSection: headingSiblings, asHeading: null,
            };
        }
        if (!view.isVisible) await view.show();
        view.post({ type: 'beginAdd', request });
    };

    command('specTodo.addItem', (ref?: ItemRef) => beginAdd(target(ref), false)); // FR-17
    command('specTodo.addChild', (ref?: ItemRef) => beginAdd(target(ref), true)); // FR-18

    const add = async (request: AddRequest, rawTitle: string) => {
        const title = rawTitle.trim();
        const kind = ItemKind.fromName(request.kind);
        if (!title || !kind) return;
        const anchor = request.anchorId === null ? undefined : target(request.anchorId);
        if (request.anchorId !== null && !anchor) return; // the list changed under the add row
        if (request.asChild) {
            const asHeading = request.asHeading === true;
            if (kind === ItemKind.SECTION && !asHeading) return;
            await create(e => e.addChild(anchor!.item, title, kind, asHeading));
        } else {
            if (kind === ItemKind.SECTION && !request.allowSection) return;
            await create(e => e.addSibling(anchor?.item ?? null, title, kind));
        }
    };

    command('specTodo.edit', async (ref?: ItemRef) => { // FR-19: inline in the list
        const t = target(ref);
        if (!t) return;
        if (!view.isVisible) await view.show();
        view.post({ type: 'beginEdit', id: t.id });
    });

    const rename = (ref: ItemRef, title: string) => {
        const t = target(ref);
        if (t && title.trim()) void session.mutate(e => e.rename(t.item, title.trim()));
    };

    const setKind = (ref: ItemRef, kindName: string) => {
        const t = target(ref);
        const kind = ItemKind.fromName(kindName);
        if (!t || !kind || (kind === ItemKind.SECTION && !t.item.isHeading)) return;
        void session.mutate(e => e.setKind(t.item, kind));
    };

    command('specTodo.delete', async (ref?: ItemRef) => { // FR-20
        const item = target(ref)?.item;
        if (!item) return;
        const n = [...item.descendants()].length;
        const detail = n > 0 ? ` and its ${n} child item${n === 1 ? '' : 's'}` : '';
        const ok = await vscode.window.showWarningMessage(`Delete "${item.title}"${detail}?`, { modal: true }, 'Delete');
        if (ok === 'Delete') await session.mutate(e => e.delete(item));
    });

    const structural = (op: (e: SpecEditor, item: SpecItem) => boolean) => async (ref?: ItemRef) => {
        const t = target(ref);
        if (!t) return;
        let line = -1;
        await session.mutate((e, model) => {
            const changed = op(e, t.item);
            if (changed) line = lineOf(model, t.item);
            return changed;
        });
        if (line >= 0) selectLine(line);
    };
    const moves: Record<MoveDirection, (ref?: ItemRef) => Promise<void>> = {
        up: structural((e, i) => e.move(i, true)),
        down: structural((e, i) => e.move(i, false)),
        indent: structural((e, i) => e.indent(i)),
        outdent: structural((e, i) => e.outdent(i)),
    };
    command('specTodo.moveUp', moves.up);
    command('specTodo.moveDown', moves.down);
    command('specTodo.indent', moves.indent);
    command('specTodo.outdent', moves.outdent);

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

    // ---------------------------------------------------------------- messages from the list webview

    context.subscriptions.push(view.onDidReceiveMessage((msg: FromWebview) => {
        switch (msg.type) {
            case 'select': selectedId = msg.id; break;
            case 'setChecked': setDone(msg.id, msg.done); break;
            case 'reveal': void vscode.commands.executeCommand('specTodo.reveal', msg.id); break;
            case 'rename': rename(msg.id, msg.title); break;
            case 'setKind': setKind(msg.id, msg.kind); break;
            case 'add': void add(msg.request, msg.title); break;
            case 'requestAdd': void beginAdd(msg.anchorId === null ? undefined : target(msg.anchorId), msg.asChild); break;
            case 'delete': void vscode.commands.executeCommand('specTodo.delete', msg.id); break;
            case 'move': void moves[msg.direction]?.(msg.id); break;
            case 'setFilter': if (['all', 'open', 'done'].includes(msg.filter)) void setSetting('specTodo.filter', msg.filter); break;
            case 'setViewMode': if (['hierarchy', 'byKind'].includes(msg.viewMode)) void setSetting('specTodo.viewMode', msg.viewMode); break;
            case 'command': if ((WEBVIEW_COMMANDS as readonly string[]).includes(msg.command)) void vscode.commands.executeCommand(msg.command); break;
        }
    }));

    update();
    await session.restore();
    return { session, list, view, viewState };
}

export function deactivate(): void {}

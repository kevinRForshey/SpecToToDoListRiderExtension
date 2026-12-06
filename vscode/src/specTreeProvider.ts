import * as vscode from 'vscode';
import { canIndent, canMove, canOutdent, ItemKind, SpecDocument, SpecItem, Status } from './engine';

export type ItemFilter = 'all' | 'open' | 'done';
export type ViewMode = 'hierarchy' | 'byKind';

export interface ItemNode {
    readonly type: 'item';
    readonly id: string;
    readonly item: SpecItem;
    /** Group-by-Kind mode: the node shows its parent path (FR-7). */
    readonly byKind: boolean;
    readonly parent: TreeNode | undefined;
    readonly children: ItemNode[];
}

export interface GroupNode {
    readonly type: 'group';
    readonly id: string;
    readonly kind: ItemKind;
    readonly children: ItemNode[];
}

export type TreeNode = ItemNode | GroupNode;

/** URI scheme that lets a FileDecorationProvider grey out done items (VS Code tree labels cannot be struck through). */
export const ITEM_SCHEME = 'spectodo-item';

/**
 * Builds the tree shown in the Spec ToDo view from the current model.
 *
 * Node ids are paths of `kind:title` (with a counter for duplicates), so they stay the same when the spec is re-parsed
 * and VS Code keeps selection and expansion across reloads (FR-13).
 */
export class SpecTreeProvider implements vscode.TreeDataProvider<TreeNode>, vscode.FileDecorationProvider {
    private readonly treeChanged = new vscode.EventEmitter<TreeNode | undefined>();
    readonly onDidChangeTreeData = this.treeChanged.event;
    private readonly decorationsChanged = new vscode.EventEmitter<undefined>();
    readonly onDidChangeFileDecorations = this.decorationsChanged.event;

    private roots: TreeNode[] = [];
    private readonly byItem = new Map<SpecItem, ItemNode>();
    /** Bumped by Expand All: new ids make VS Code forget collapsed state, and every node starts expanded. */
    private epoch = 0;

    constructor(
        private model: () => SpecDocument | undefined,
        private settings: () => { filter: ItemFilter; viewMode: ViewMode },
    ) {}

    /** Rebuilds the tree from the current model. */
    refresh(): void {
        this.roots = this.build();
        this.treeChanged.fire(undefined);
        this.decorationsChanged.fire(undefined);
    }

    expandAll(): void {
        this.epoch++;
        this.refresh();
    }

    /** The node currently showing `item` (in either view mode), if it is visible. */
    nodeFor(item: SpecItem): ItemNode | undefined { return this.byItem.get(item); }

    get isEmpty(): boolean { return this.roots.length === 0; }

    getChildren(element?: TreeNode): TreeNode[] { return element ? element.children : this.roots; }

    getParent(element: TreeNode): TreeNode | undefined { return element.type === 'item' ? element.parent : undefined; }

    getTreeItem(node: TreeNode): vscode.TreeItem {
        const expand = node.children.length > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None;
        if (node.type === 'group') {
            const t = new vscode.TreeItem(node.kind.pluralName, expand);
            t.id = node.id;
            t.description = String(node.children.length);
            t.iconPath = new vscode.ThemeIcon('symbol-folder', kindColor(node.kind));
            t.contextValue = 'kindGroup';
            return t;
        }

        const item = node.item;
        const status = item.status;
        const t = new vscode.TreeItem(item.title || '(untitled)', expand);
        t.id = node.id;
        // Every item has a checkbox (FR-16a); a partly done group shows unchecked plus the partial icon (FR-9).
        t.checkboxState = status === Status.DONE ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked;
        t.iconPath = new vscode.ThemeIcon(STATUS_ICON[status], kindColor(item.kind));
        t.resourceUri = vscode.Uri.from({ scheme: ITEM_SCHEME, path: '/' + encodeURIComponent(node.id), query: status === Status.DONE ? 'done' : '' });

        const parts: string[] = [];
        if (item.kind !== ItemKind.SECTION) parts.push(item.kind.displayName.toUpperCase());
        const checkable = [...item.descendants()].filter(d => d.hasOwnCheckbox);
        if (checkable.length > 0) parts.push(`${checkable.filter(d => d.checked === true).length}/${checkable.length}`);
        if (node.byKind) {
            const path = item.path().slice(1).map(p => p.title);
            if (path.length > 0) parts.push('— ' + path.join(' › '));
        }
        t.description = parts.join('  ');
        t.tooltip = tooltip(item, status);
        t.accessibilityInformation = { label: `${item.kind.displayName} ${item.title}, ${STATUS_LABEL[status]}` };
        t.contextValue = contextValue(item);
        // Single click shows the line without leaving the tree (FR-12).
        t.command = { command: 'specTodo.reveal', title: 'Go to Line', arguments: [node] };
        return t;
    }

    /** Greys out done items (FR-8). */
    provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
        if (uri.scheme !== ITEM_SCHEME || uri.query !== 'done') return undefined;
        return new vscode.FileDecoration(undefined, 'Done', new vscode.ThemeColor('disabledForeground'));
    }

    private build(): TreeNode[] {
        this.byItem.clear();
        const model = this.model();
        if (!model) return [];
        const { filter, viewMode } = this.settings();
        const matches = (i: SpecItem): boolean =>
            filter === 'all' || (i.hasOwnCheckbox && (filter === 'done') === (i.status === Status.DONE));
        const visible = (i: SpecItem): boolean => matches(i) || [...i.descendants()].some(matches); // FR-10

        if (viewMode === 'hierarchy') {
            const add = (parentItem: SpecItem, parentNode: ItemNode | undefined, prefix: string): ItemNode[] => {
                const seen = new Map<string, number>();
                const out: ItemNode[] = [];
                for (const child of parentItem.childItems) {
                    if (!visible(child)) continue;
                    const id = uniqueId(prefix, child, seen);
                    const node: ItemNode = { type: 'item', id, item: child, byKind: false, parent: parentNode, children: [] };
                    node.children.push(...add(child, node, id));
                    this.byItem.set(child, node);
                    out.push(node);
                }
                return out;
            };
            return add(model.root, undefined, `${this.epoch}:H`);
        }

        // FR-7: one group per kind, in kind order; untracked plain sections are left out of the All view.
        const groups: GroupNode[] = [];
        for (const kind of ItemKind.entries) {
            const items = model.allItems().filter(i =>
                i.kind === kind && (filter === 'all' ? i.kind !== ItemKind.SECTION || i.hasOwnCheckbox : matches(i)));
            if (items.length === 0) continue;
            const group: GroupNode = { type: 'group', id: `${this.epoch}:G:${kind.name}`, kind, children: [] };
            const seen = new Map<string, number>();
            for (const item of items) {
                const path = item.path().slice(1).map(p => `${p.kind.name}:${p.title}`).join('/');
                const node: ItemNode = { type: 'item', id: uniqueId(`${group.id}/${path}`, item, seen), item, byKind: true, parent: group, children: [] };
                this.byItem.set(item, node);
                group.children.push(node);
            }
            groups.push(group);
        }
        return groups;
    }

    dispose(): void {
        this.treeChanged.dispose();
        this.decorationsChanged.dispose();
    }
}

const STATUS_ICON: Record<Status, string> = {
    [Status.DONE]: 'pass-filled',
    [Status.PARTIAL]: 'issue-draft',
    [Status.OPEN]: 'circle-large-outline',
    [Status.NONE]: 'circle-small-filled',
};

const STATUS_LABEL: Record<Status, string> = {
    [Status.DONE]: 'done',
    [Status.PARTIAL]: 'partly done',
    [Status.OPEN]: 'not done',
    [Status.NONE]: 'not tracked',
};

function kindColor(kind: ItemKind): vscode.ThemeColor {
    return new vscode.ThemeColor(`specTodo.kind.${kind.name.toLowerCase()}`);
}

function uniqueId(prefix: string, item: SpecItem, seen: Map<string, number>): string {
    const key = `${item.kind.name}:${item.title}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `${prefix}/${key}${n > 0 ? `#${n}` : ''}`;
}

/** Space-separated flags that drive which item actions are shown and enabled (`viewItem =~ /\bflag\b/`). */
function contextValue(item: SpecItem): string {
    const flags = ['item', item.isHeading ? 'heading' : 'taskLine'];
    if (item.status === Status.DONE) flags.push('done'); else flags.push('notDone');
    if (canMove(item, true)) flags.push('canMoveUp');
    if (canMove(item, false)) flags.push('canMoveDown');
    if (canIndent(item)) flags.push('canIndent');
    if (canOutdent(item)) flags.push('canOutdent');
    return flags.join(' ');
}

function tooltip(item: SpecItem, status: Status): vscode.MarkdownString {
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${item.kind.displayName}**: `).appendText(item.title || '(untitled)');
    md.appendMarkdown(`\n\n${STATUS_LABEL[status]}`);
    const path = item.path().slice(1).map(p => p.title);
    if (path.length > 0) md.appendText(`\n\n${path.join(' › ')}`);
    if (item.sourceLine >= 0) md.appendMarkdown(`\n\nLine ${item.sourceLine + 1}`);
    return md;
}

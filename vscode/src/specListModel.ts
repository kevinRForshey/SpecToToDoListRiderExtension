import { canIndent, canMove, canOutdent, ItemKind, SpecDocument, SpecItem, Status } from './engine';
import type { ItemFilter, ItemStatus, ViewItem, ViewMode, ViewNode } from './webview/protocol';

export type { ItemFilter, ViewMode } from './webview/protocol';

export interface ItemNode {
    readonly type: 'item';
    readonly id: string;
    readonly item: SpecItem;
    /** Group-by-Kind mode: the node shows its parent path (FR-7). */
    readonly byKind: boolean;
    readonly parent: ListNode | undefined;
    readonly children: ItemNode[];
}

export interface GroupNode {
    readonly type: 'group';
    readonly id: string;
    readonly kind: ItemKind;
    readonly children: ItemNode[];
}

export type ListNode = ItemNode | GroupNode;

/**
 * Builds what the Spec ToDo list shows from the current model: the hierarchy or the by-kind groups, filtered.
 *
 * Node ids are paths of `kind:title` (with a counter for duplicates), so they stay the same when the spec is re-parsed
 * and the list keeps selection and collapsed state across reloads (FR-13). No `vscode` dependency, so it's unit-tested.
 */
export class SpecListModel {
    private roots: ListNode[] = [];
    private readonly byItem = new Map<SpecItem, ItemNode>();
    private readonly byId = new Map<string, ListNode>();

    constructor(
        private readonly model: () => SpecDocument | undefined,
        private readonly settings: () => { filter: ItemFilter; viewMode: ViewMode },
    ) {}

    /** Rebuilds the nodes from the current model. */
    refresh(): void { this.roots = this.build(); }

    /** The node currently showing `item` (in either view mode), if it is visible. */
    nodeFor(item: SpecItem): ItemNode | undefined { return this.byItem.get(item); }

    nodeById(id: string): ListNode | undefined { return this.byId.get(id); }

    get isEmpty(): boolean { return this.roots.length === 0; }

    getChildren(element?: ListNode): ListNode[] { return element ? element.children : this.roots; }

    getParent(element: ListNode): ListNode | undefined { return element.type === 'item' ? element.parent : undefined; }

    /** The nodes as plain data for the webview. */
    toView(): ViewNode[] {
        const item = (n: ItemNode): ViewItem => {
            const i = n.item;
            const checkable = [...i.descendants()].filter(d => d.hasOwnCheckbox);
            return {
                type: 'item',
                id: n.id,
                title: i.title,
                kind: i.kind.name,
                status: STATUS[i.status],
                isHeading: i.isHeading,
                done: checkable.filter(d => d.checked === true).length,
                total: checkable.length,
                path: n.byKind ? i.path().slice(1).map(p => p.title).join(' › ') || undefined : undefined,
                line: i.sourceLine + 1,
                canMoveUp: canMove(i, true),
                canMoveDown: canMove(i, false),
                canIndent: canIndent(i),
                canOutdent: canOutdent(i),
                children: n.children.map(item),
            };
        };
        return this.roots.map(n => n.type === 'item'
            ? item(n)
            : { type: 'group', id: n.id, kind: n.kind.name, label: n.kind.pluralName, children: n.children.map(item) });
    }

    private build(): ListNode[] {
        this.byItem.clear();
        this.byId.clear();
        const model = this.model();
        if (!model) return [];
        const { filter, viewMode } = this.settings();
        const matches = (i: SpecItem): boolean =>
            filter === 'all' || (i.hasOwnCheckbox && (filter === 'done') === (i.status === Status.DONE));
        const visible = (i: SpecItem): boolean => matches(i) || [...i.descendants()].some(matches); // FR-10
        const register = <T extends ListNode>(node: T): T => {
            this.byId.set(node.id, node);
            if (node.type === 'item') this.byItem.set(node.item, node);
            return node;
        };

        if (viewMode === 'hierarchy') {
            const add = (parentItem: SpecItem, parentNode: ItemNode | undefined, prefix: string): ItemNode[] => {
                const seen = new Map<string, number>();
                const out: ItemNode[] = [];
                for (const child of parentItem.childItems) {
                    if (!visible(child)) continue;
                    const id = uniqueId(prefix, child, seen);
                    const node = register<ItemNode>({ type: 'item', id, item: child, byKind: false, parent: parentNode, children: [] });
                    node.children.push(...add(child, node, id));
                    out.push(node);
                }
                return out;
            };
            return add(model.root, undefined, 'H');
        }

        // FR-7: one group per kind, in kind order; untracked plain sections are left out of the All view.
        const groups: GroupNode[] = [];
        for (const kind of ItemKind.entries) {
            const items = model.allItems().filter(i =>
                i.kind === kind && (filter === 'all' ? i.kind !== ItemKind.SECTION || i.hasOwnCheckbox : matches(i)));
            if (items.length === 0) continue;
            const group = register<GroupNode>({ type: 'group', id: `G:${kind.name}`, kind, children: [] });
            const seen = new Map<string, number>();
            for (const item of items) {
                const path = item.path().slice(1).map(p => `${p.kind.name}:${p.title}`).join('/');
                group.children.push(register<ItemNode>({
                    type: 'item', id: uniqueId(`${group.id}/${path}`, item, seen), item, byKind: true, parent: group, children: [],
                }));
            }
            groups.push(group);
        }
        return groups;
    }
}

const STATUS: Record<Status, ItemStatus> = {
    [Status.DONE]: 'done',
    [Status.PARTIAL]: 'partial',
    [Status.OPEN]: 'open',
    [Status.NONE]: 'none',
};

function uniqueId(prefix: string, item: SpecItem, seen: Map<string, number>): string {
    const key = `${item.kind.name}:${item.title}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `${prefix}/${key}${n > 0 ? `#${n}` : ''}`;
}

/** Default kind for a new child of an item of `parentKind` (same rule as the Rider plugin). */
export function defaultChildKind(parentKind: ItemKind, parentIsTaskLine: boolean): ItemKind {
    switch (parentKind) {
        case ItemKind.EPIC: return parentIsTaskLine ? ItemKind.TASK : ItemKind.FEATURE;
        case ItemKind.FEATURE: case ItemKind.STORY: return ItemKind.TASK;
        case ItemKind.TASK: case ItemKind.SUBTASK: case ItemKind.BUG: case ItemKind.CHORE: return ItemKind.SUBTASK;
        default: return ItemKind.TASK;
    }
}

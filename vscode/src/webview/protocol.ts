// Messages between the extension (src/specListView.ts) and the list webview (src/webview/main.ts).
// No `vscode` import: both sides compile this file.

export type ItemFilter = 'all' | 'open' | 'done';
export type ViewMode = 'hierarchy' | 'byKind';
export type ItemStatus = 'done' | 'open' | 'partial' | 'none';
export type MoveDirection = 'up' | 'down' | 'indent' | 'outdent';

export interface KindInfo {
    /** `ItemKind.name`, e.g. `TASK`. */
    readonly name: string;
    readonly label: string;
}

export interface ViewItem {
    readonly type: 'item';
    readonly id: string;
    readonly title: string;
    readonly kind: string;
    readonly status: ItemStatus;
    readonly isHeading: boolean;
    /** Checked / total of the checkable items below this one (0 / 0 for a leaf). */
    readonly done: number;
    readonly total: number;
    /** Group-by-Kind mode: the item's parent path (`Epic › Feature`). */
    readonly path?: string;
    /** 1-based line in the spec, or 0 for an item not yet saved. */
    readonly line: number;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
    readonly canIndent: boolean;
    readonly canOutdent: boolean;
    readonly children: ViewItem[];
}

export interface ViewGroup {
    readonly type: 'group';
    readonly id: string;
    readonly kind: string;
    readonly label: string;
    readonly children: ViewItem[];
}

export type ViewNode = ViewItem | ViewGroup;

export interface ViewState {
    readonly hasSpec: boolean;
    readonly fileName?: string;
    readonly relativePath?: string;
    readonly dirty: boolean;
    readonly autoSave: boolean;
    readonly error?: string;
    readonly done: number;
    readonly total: number;
    readonly filter: ItemFilter;
    readonly viewMode: ViewMode;
    /** Name of the Markdown file in the active editor, offered by the empty state. */
    readonly activeMarkdown?: string;
    readonly kinds: KindInfo[];
    readonly roots: ViewNode[];
}

/** Opens the inline "new item" row. */
export interface AddRequest {
    /** Item the new one goes after (sibling) or into (child); null adds at the end of the top level. */
    readonly anchorId: string | null;
    readonly asChild: boolean;
    readonly kind: string;
    /** Section (a plain heading) is only offered when the new item will be a heading. */
    readonly allowSection: boolean;
    /** Under a heading the child can be a sub-heading or a task-list line: the default, or null when there's no choice. */
    readonly asHeading: boolean | null;
}

export type ToWebview =
    | { readonly type: 'state'; readonly state: ViewState }
    | { readonly type: 'select'; readonly id: string }
    | { readonly type: 'beginEdit'; readonly id: string }
    | { readonly type: 'beginAdd'; readonly request: AddRequest }
    | { readonly type: 'expandAll' }
    | { readonly type: 'collapseAll' }
    | { readonly type: 'focusSearch' };

export type FromWebview =
    | { readonly type: 'ready' }
    | { readonly type: 'select'; readonly id: string | null }
    | { readonly type: 'setChecked'; readonly id: string; readonly done: boolean }
    | { readonly type: 'reveal'; readonly id: string }
    | { readonly type: 'rename'; readonly id: string; readonly title: string }
    | { readonly type: 'setKind'; readonly id: string; readonly kind: string }
    | { readonly type: 'add'; readonly request: AddRequest; readonly title: string }
    | { readonly type: 'requestAdd'; readonly anchorId: string | null; readonly asChild: boolean }
    | { readonly type: 'delete'; readonly id: string }
    | { readonly type: 'move'; readonly id: string; readonly direction: MoveDirection }
    | { readonly type: 'setFilter'; readonly filter: ItemFilter }
    | { readonly type: 'setViewMode'; readonly viewMode: ViewMode }
    | { readonly type: 'command'; readonly command: WebviewCommand };

/** Extension commands the webview's buttons may run (anything else is ignored). */
export const WEBVIEW_COMMANDS = [
    'specTodo.openSpec', 'specTodo.chooseSpec', 'specTodo.reload', 'specTodo.save', 'specTodo.revert',
    'specTodo.enableAutoSave', 'specTodo.disableAutoSave',
] as const;
export type WebviewCommand = (typeof WEBVIEW_COMMANDS)[number];

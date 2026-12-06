// The Spec ToDo list webview. Bundled by esbuild into dist/webview.js and styled by media/list.css.
// It renders the ViewState the extension sends and posts every action back; the spec itself lives in the extension.

import type { AddRequest, FromWebview, ItemFilter, ToWebview, ViewItem, ViewNode, ViewState } from './protocol';

interface VsCodeApi {
    postMessage(message: FromWebview): void;
    getState(): Persisted | undefined;
    setState(state: Persisted): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

/** Kept by VS Code while the view is hidden or the window reloads. */
interface Persisted {
    readonly collapsed: string[];
    readonly search: string;
    readonly selected: string | null;
}

const vscode = acquireVsCodeApi();
const post = (m: FromWebview) => vscode.postMessage(m);

// ------------------------------------------------------------------------------------------------ icons

const ICONS = {
    chevron: '<path d="M6 4l4 4-4 4"/>',
    check: '<path d="M3.5 8.5l3 3 6-7"/>',
    dash: '<path d="M4.5 8h7"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    addChild: '<path d="M3 3v5.5a1.5 1.5 0 0 0 1.5 1.5H9"/><path d="M12 7.5v5M9.5 10h5"/>',
    edit: '<path d="M10.5 2.5l3 3L6 13H3v-3z"/><path d="M9 4l3 3"/>',
    goto: '<path d="M9 2.5H3.5v11h9V7"/><path d="M8 8l5.5-5.5M10 2.5h3.5V6"/>',
    trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9"/>',
    search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>',
    close: '<path d="M4 4l8 8M12 4l-8 8"/>',
    tree: '<path d="M3 3.5h4M5 6.5h4M5 9.5h6M5 12.5h4M3.5 3.5v9"/>',
    kinds: '<path d="M2.5 3.5h4l7 7-3 3-7-7z"/><circle cx="5" cy="6" r=".6"/>',
    expand: '<path d="M4 6l4 4 4-4"/>',
    collapse: '<path d="M4 10l4-4 4 4"/>',
    save: '<path d="M3 2.5h8l2.5 2.5v8.5H3z"/><path d="M5.5 2.5v3h5v-3M5.5 13.5V9.5h5v4"/>',
    revert: '<path d="M4 6.5h6a3 3 0 0 1 0 6H6"/><path d="M6.5 4L4 6.5 6.5 9"/>',
    file: '<path d="M4 1.5h5.5L13 5v9.5H4z"/><path d="M9.5 1.5V5H13"/>',
    folder: '<path d="M2 4.5V12.5h11l1.5-5H4.5L3 12.5"/><path d="M2 4.5h4l1 1.5h5v1.5"/>',
    refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.6"/><path d="M12 2v3h-3"/>',
    done: '<circle cx="8" cy="8" r="6"/><path d="M5.5 8.2l1.8 1.8 3.4-3.8"/>',
    autosave: '<path d="M3 2.5h8l2.5 2.5v8.5H3z"/><path d="M6 8.5l1.5 1.5 3-3"/>',
} as const;
type IconName = keyof typeof ICONS;

function icon(name: IconName, cls = ''): SVGSVGElement {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', `icon ${cls}`.trim());
    svg.innerHTML = ICONS[name];
    return svg;
}

// ------------------------------------------------------------------------------------------------ DOM helpers

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
    tag: K, props: Record<string, unknown> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = String(v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
    return el;
}

function iconButton(name: IconName, title: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
    return h('button', {
        class: `icon-btn ${cls}`.trim(), title, 'aria-label': title, tabindex: -1,
        onclick: (e: MouseEvent) => { e.stopPropagation(); onClick(e); },
        ondblclick: (e: MouseEvent) => e.stopPropagation(),
    }, icon(name));
}

// ------------------------------------------------------------------------------------------------ state

const saved = vscode.getState();
let state: ViewState | undefined;
const collapsed = new Set<string>(saved?.collapsed ?? []);
let search = saved?.search ?? '';
let selected: string | null = saved?.selected ?? null;
/** Item whose title is being edited inline. */
let editing: string | null = null;
/** The inline "new item" row, if open. */
let adding: { request: AddRequest; kind: string; asHeading: boolean | null; title: string } | null = null;
/** After adding with Enter, open another add row after the new item once it's selected. */
let continueAdding = false;

/** Rows in display order, for keyboard navigation. */
interface Row { readonly node: ViewNode; readonly depth: number; readonly parentId: string | null; readonly el: HTMLElement }
let rows: Row[] = [];

const persist = () => vscode.setState({ collapsed: [...collapsed], search, selected });

// ------------------------------------------------------------------------------------------------ shell

const app = document.getElementById('app')!;
const header = h('header', { class: 'header' });
const searchInput = h('input', {
    class: 'search-input', type: 'text', placeholder: 'Filter items', 'aria-label': 'Filter items', spellcheck: 'false',
});
const searchClear = iconButton('close', 'Clear filter', () => { setSearch(''); searchInput.focus(); }, 'search-clear');
const segmented = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Show' });
const toolbarButtons = h('div', { class: 'toolbar-buttons' });
const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'search' }, icon('search', 'search-icon'), searchInput, searchClear),
    h('div', { class: 'toolbar-row' }, segmented, toolbarButtons));
const listEl = h('div', { class: 'list', role: 'tree', tabindex: 0, 'aria-label': 'Spec items' });
const main = h('main', { class: 'main' });
const kindMenu = h('div', { class: 'kind-menu', role: 'menu', hidden: true });
app.append(h('div', { class: 'top' }, header, toolbar), main, kindMenu);

searchInput.value = search;
searchInput.addEventListener('input', () => setSearch(searchInput.value, false));
searchInput.addEventListener('keydown', e => {
    if (e.key === 'Escape') { if (search) setSearch(''); else listEl.focus(); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 'Enter') { focusList(); e.preventDefault(); }
});

function setSearch(value: string, syncInput = true) {
    search = value;
    if (syncInput) searchInput.value = value;
    persist();
    renderList();
}

// ------------------------------------------------------------------------------------------------ header

function renderHeader() {
    header.replaceChildren();
    toolbar.hidden = !state?.hasSpec || !!state.error;
    if (!state?.hasSpec) return;

    const file = h('button', {
        class: 'file', title: `${state.relativePath ?? state.fileName}\nClick to choose another spec`,
        onclick: () => post({ type: 'command', command: 'specTodo.chooseSpec' }),
    }, icon('file', 'file-icon'), h('span', { class: 'file-name' }, state.fileName ?? ''));

    const actions = h('div', { class: 'header-actions' });
    if (state.autoSave) {
        actions.append(h('span', { class: 'pill', title: 'Every change is saved straight away (specTodo.autoSave)' }, icon('autosave'), 'Auto-save'));
    }
    actions.append(iconButton('refresh', 'Reload from disk', () => post({ type: 'command', command: 'specTodo.reload' })));

    header.append(h('div', { class: 'file-row' }, file, actions));
    if (state.dirty) {
        header.append(h('div', { class: 'unsaved-bar', role: 'status' },
            h('span', { class: 'unsaved-dot' }), h('span', { class: 'unsaved-text' }, 'Unsaved'),
            h('button', { class: 'btn small', onclick: () => post({ type: 'command', command: 'specTodo.revert' }), title: 'Discard all unsaved changes' },
                icon('revert'), 'Revert'),
            h('button', { class: 'btn primary small', onclick: () => post({ type: 'command', command: 'specTodo.save' }), title: 'Save the spec (Ctrl+S)' },
                icon('save'), 'Save')));
    }
    if (state.error) return;

    const { done, total } = state;
    const pct = total === 0 ? 0 : Math.floor((done * 100) / total);
    const complete = total > 0 && done === total;
    const fill = h('div', { class: 'bar-fill' });
    fill.style.width = `${pct}%`;
    header.append(h('div', { class: `progress ${complete ? 'complete' : ''}` },
        h('div', { class: 'progress-text' },
            complete
                ? h('span', { class: 'progress-label' }, icon('done', 'done-icon'), 'All done!')
                : h('span', { class: 'progress-label' }, h('strong', {}, String(done)), ` of ${total} done`),
            h('span', { class: 'progress-pct' }, `${pct}%`)),
        h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-label': 'Progress' }, fill)));
}

function renderToolbar() {
    if (!state?.hasSpec) return;
    segmented.replaceChildren(...(['all', 'open', 'done'] as ItemFilter[]).map(f => h('button', {
        class: `seg ${state!.filter === f ? 'active' : ''}`, role: 'radio', 'aria-checked': String(state!.filter === f),
        onclick: () => post({ type: 'setFilter', filter: f }),
    }, f === 'all' ? 'All' : f === 'open' ? 'Open' : 'Done')));

    const byKind = state.viewMode === 'byKind';
    toolbarButtons.replaceChildren(
        iconButton(byKind ? 'tree' : 'kinds', byKind ? 'Show hierarchy' : 'Group by kind',
            () => post({ type: 'setViewMode', viewMode: byKind ? 'hierarchy' : 'byKind' })),
        iconButton('expand', 'Expand all', expandAll),
        iconButton('collapse', 'Collapse all', collapseAll),
        iconButton('plus', 'Add item (Insert)', () => post({ type: 'requestAdd', anchorId: selectedItem()?.id ?? null, asChild: false }), 'accent'),
    );
    searchClear.hidden = !search;
}

// ------------------------------------------------------------------------------------------------ main area

function render() {
    renderHeader();
    renderToolbar();
    if (!state) { main.replaceChildren(); return; }
    if (!state.hasSpec) { main.replaceChildren(welcome()); return; }
    if (state.error) {
        main.replaceChildren(h('div', { class: 'notice error' },
            h('p', {}, state.error),
            h('div', { class: 'buttons' },
                h('button', { class: 'btn primary', onclick: () => post({ type: 'command', command: 'specTodo.reload' }) }, 'Try again'),
                h('button', { class: 'btn', onclick: () => post({ type: 'command', command: 'specTodo.chooseSpec' }) }, 'Choose spec…'))));
        return;
    }
    if (!main.contains(listEl)) main.replaceChildren(listEl);
    renderList();
}

function welcome(): HTMLElement {
    const open = state?.activeMarkdown;
    return h('div', { class: 'welcome' },
        h('div', { class: 'welcome-art', 'aria-hidden': 'true' },
            h('div', { class: 'art-row done' }, h('span', { class: 'art-box' }, icon('check')), h('span', { class: 'art-line w70' })),
            h('div', { class: 'art-row done' }, h('span', { class: 'art-box' }, icon('check')), h('span', { class: 'art-line w50' })),
            h('div', { class: 'art-row' }, h('span', { class: 'art-box' }), h('span', { class: 'art-line w60' }))),
        h('h2', {}, 'Turn a spec into a ToDo list'),
        h('p', { class: 'muted' }, 'Open a Markdown file with headings and task-list items. Checking items off here updates the file.'),
        h('div', { class: 'buttons stacked' },
            open && h('button', { class: 'btn primary', onclick: () => post({ type: 'command', command: 'specTodo.openSpec' }) },
                icon('file'), `Open ${open}`),
            h('button', { class: `btn ${open ? '' : 'primary'}`, onclick: () => post({ type: 'command', command: 'specTodo.chooseSpec' }) },
                icon('folder'), 'Choose a spec…')),
        h('pre', { class: 'sample' },
            h('span', { class: 'tok-h' }, '## Epic: '), 'Checkout\n',
            h('span', { class: 'tok-h' }, '### Feature: '), 'Payment\n',
            h('span', { class: 'tok-b' }, '- [x] '), h('span', { class: 'tok-k' }, 'Task: '), 'Integrate gateway\n',
            h('span', { class: 'tok-b' }, '- [ ] '), h('span', { class: 'tok-k' }, 'Bug: '), 'Double charge'));
}

// ------------------------------------------------------------------------------------------------ list

/** With a filter text, a node is shown when it or a descendant matches; null means "no filter". */
function searchMatches(): Set<string> | null {
    const q = search.trim().toLowerCase();
    if (!q || !state) return null;
    const shown = new Set<string>();
    const visit = (n: ViewNode): boolean => {
        const self = n.type === 'item' ? n.title.toLowerCase().includes(q) || kindLabel(n.kind).toLowerCase().includes(q) : false;
        let any = false;
        for (const c of n.children) any = visit(c) || any;
        if (self || any) shown.add(n.id);
        return self || any;
    };
    state.roots.forEach(visit);
    return shown;
}

function renderList() {
    if (!state?.hasSpec || state.error) return;
    searchClear.hidden = !search;
    const filter = searchMatches();
    const hadFocus = listEl.contains(document.activeElement) || document.activeElement === listEl;
    rows = [];
    const frag = document.createDocumentFragment();
    const addRow = adding;

    const walk = (nodes: ViewNode[], depth: number, parentId: string | null) => {
        for (const node of nodes) {
            if (filter && !filter.has(node.id)) continue;
            const el = node.type === 'group' ? groupRow(node, depth) : itemRow(node, depth);
            rows.push({ node, depth, parentId, el });
            frag.append(el);
            const open = filter !== null || !collapsed.has(node.id);
            if (node.children.length > 0 && open) walk(node.children, depth + 1, node.id);
            if (addRow && node.id === addRow.request.anchorId) {
                if (addRow.request.asChild && node.type === 'item') {
                    collapsed.delete(node.id);
                    if (node.children.length > 0 && !open) walk(node.children, depth + 1, node.id);
                    frag.append(addRowEl(depth + 1));
                } else if (!addRow.request.asChild) {
                    frag.append(addRowEl(depth));
                }
            }
        }
    };
    walk(state.roots, 0, null);
    if (addRow && (addRow.request.anchorId === null || !rows.some(r => r.node.id === addRow.request.anchorId))) frag.append(addRowEl(0));

    listEl.replaceChildren(frag);
    if (rows.length === 0 && !addRow) {
        listEl.append(h('div', { class: 'empty' },
            search ? `No items match “${search.trim()}”.`
                : state.filter === 'all' ? 'This spec has no headings or task-list items yet.'
                    : state.filter === 'open' ? 'Nothing left to do here.' : 'Nothing is done yet.',
            !search && state.filter === 'all' && h('button', {
                class: 'btn primary small', onclick: () => post({ type: 'requestAdd', anchorId: null, asChild: false }),
            }, icon('plus'), 'Add the first item')));
    }

    if (selected && !rows.some(r => r.node.id === selected)) selected = null;
    updateSelection(false);
    if (hadFocus && !editing && !adding) listEl.focus({ preventScroll: true });
    const input = listEl.querySelector<HTMLInputElement>('input.inline-input');
    if (input) { input.focus(); if (editing) input.select(); }
}

function indent(depth: number): HTMLElement {
    const el = h('span', { class: 'indent' });
    for (let i = 0; i < depth; i++) el.append(h('span', { class: 'guide' }));
    return el;
}

function twisty(node: ViewNode): HTMLElement {
    if (node.children.length === 0) return h('span', { class: 'twisty' });
    const open = !collapsed.has(node.id) || search.trim() !== '';
    return h('span', {
        class: `twisty ${open ? 'open' : ''}`,
        onclick: (e: MouseEvent) => { e.stopPropagation(); toggleCollapsed(node.id); },
    }, icon('chevron'));
}

function groupRow(node: Extract<ViewNode, { type: 'group' }>, depth: number): HTMLElement {
    const row = h('div', {
        class: `row group k-${node.kind}`, role: 'treeitem', 'aria-level': depth + 1,
        'aria-expanded': String(!collapsed.has(node.id)), dataset: { id: node.id },
        'data-vscode-context': JSON.stringify({ webviewSection: 'group', preventDefaultContextMenuItems: true }),
    },
    indent(depth), twisty(node),
    h('span', { class: 'kind-dot' }),
    h('span', { class: 'title' }, node.label),
    h('span', { class: 'meta' }, h('span', { class: 'count' }, String(node.children.length))));
    wireRow(row, node);
    return row;
}

function itemRow(item: ViewItem, depth: number): HTMLElement {
    const isEditing = editing === item.id;
    const row = h('div', {
        class: `row item k-${item.kind} s-${item.status} ${item.isHeading ? 'heading' : ''} ${isEditing ? 'editing' : ''}`,
        role: 'treeitem', 'aria-level': depth + 1,
        'aria-expanded': item.children.length > 0 ? String(!collapsed.has(item.id)) : undefined,
        'aria-checked': item.status === 'done' ? 'true' : item.status === 'partial' ? 'mixed' : 'false',
        'aria-label': `${kindLabel(item.kind)} ${item.title}, ${STATUS_TEXT[item.status]}${item.total ? `, ${item.done} of ${item.total} done` : ''}`,
        dataset: { id: item.id },
        'data-vscode-context': JSON.stringify({
            webviewSection: 'item', itemId: item.id, preventDefaultContextMenuItems: true,
            isDone: item.status === 'done', canMoveUp: item.canMoveUp, canMoveDown: item.canMoveDown,
            canIndent: item.canIndent, canOutdent: item.canOutdent,
        }),
    });

    const check = h('span', {
        class: 'check', role: 'checkbox', 'aria-hidden': 'true',
        title: item.status === 'done' ? 'Mark not done (Space)' : 'Mark done (Space)',
        onclick: (e: MouseEvent) => { e.stopPropagation(); select(item.id); toggle(item); },
        ondblclick: (e: MouseEvent) => e.stopPropagation(),
    }, icon('check', 'mark-check'), icon('dash', 'mark-dash'));

    const badge = item.kind === 'SECTION' ? null : h('button', {
        class: 'badge', tabindex: -1, title: `${kindLabel(item.kind)}: click to change the kind`,
        onclick: (e: MouseEvent) => { e.stopPropagation(); select(item.id); openKindMenu(e.currentTarget as HTMLElement, item.kind, item.isHeading, k => post({ type: 'setKind', id: item.id, kind: k })); },
        ondblclick: (e: MouseEvent) => e.stopPropagation(),
    }, kindLabel(item.kind));

    const title = isEditing ? inlineInput(item.title, 'Title', value => {
        editing = null;
        if (value && value !== item.title) post({ type: 'rename', id: item.id, title: value });
        renderList();
        focusList();
    }, () => { editing = null; renderList(); focusList(); })
        : h('span', { class: 'title', ondblclick: (e: MouseEvent) => { e.stopPropagation(); beginEdit(item.id); } },
            ...highlight(item.title || '(untitled)'),
            item.path ? h('span', { class: 'path' }, item.path) : null);

    const meta = h('span', { class: 'meta' });
    if (item.total > 0) {
        const fill = h('span', { class: 'mini-fill' });
        fill.style.width = `${Math.round((item.done * 100) / item.total)}%`;
        meta.append(h('span', { class: 'mini-bar', 'aria-hidden': 'true' }, fill), h('span', { class: 'count' }, `${item.done}/${item.total}`));
    }

    const actions = isEditing ? null : h('span', { class: 'actions' },
        iconButton('addChild', 'Add child (Shift+Insert)', () => { select(item.id); post({ type: 'requestAdd', anchorId: item.id, asChild: true }); }),
        iconButton('edit', 'Rename (F2)', () => beginEdit(item.id)),
        item.line > 0 ? iconButton('goto', `Go to line ${item.line} (Enter)`, () => post({ type: 'reveal', id: item.id })) : null,
        iconButton('trash', 'Delete… (Delete)', () => post({ type: 'delete', id: item.id })));

    row.append(indent(depth), twisty(item), check, badge ?? '', title, meta, actions ?? '');
    wireRow(row, item);
    return row;
}

function wireRow(row: HTMLElement, node: ViewNode) {
    row.addEventListener('mousedown', e => { if (e.button === 0 && !(e.target as HTMLElement).closest('input')) e.preventDefault(); });
    row.addEventListener('click', () => { select(node.id); focusList(); });
    row.addEventListener('dblclick', () => { if (node.children.length > 0) toggleCollapsed(node.id); });
    row.addEventListener('contextmenu', () => { select(node.id); focusList(); });
}

/** Splits `text` around the filter text so matches can be highlighted. */
function highlight(text: string): Child[] {
    const q = search.trim();
    if (!q) return [text];
    const out: Child[] = [];
    const lower = text.toLowerCase();
    const ql = q.toLowerCase();
    let i = 0;
    for (let at = lower.indexOf(ql); at >= 0; at = lower.indexOf(ql, i)) {
        out.push(text.slice(i, at), h('mark', {}, text.slice(at, at + q.length)));
        i = at + q.length;
    }
    out.push(text.slice(i));
    return out;
}

function inlineInput(value: string, placeholder: string, commit: (value: string, viaEnter: boolean) => void, cancel: () => void): HTMLInputElement {
    let done = false;
    const input = h('input', { class: 'inline-input', type: 'text', placeholder, 'aria-label': placeholder, spellcheck: 'false' });
    input.value = value;
    input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); done = true; commit(input.value.trim(), true); }
        else if (e.key === 'Escape') { e.preventDefault(); done = true; cancel(); }
    });
    input.addEventListener('blur', () => { if (!done && kindMenu.hidden) { done = true; commit(input.value.trim(), false); } });
    input.addEventListener('click', e => e.stopPropagation());
    input.addEventListener('dblclick', e => e.stopPropagation());
    return input;
}

function addRowEl(depth: number): HTMLElement {
    const a = adding!;
    const headingStyle = a.asHeading === true;
    const placeholder = `New ${a.kind === 'SECTION' ? 'section' : kindLabel(a.kind).toLowerCase()}… (Enter to add, Esc to close)`;
    // Enter adds and opens another row after the new item; clicking away adds and stops.
    const input = inlineInput(a.title, placeholder, (value, viaEnter) => {
        if (!value) { closeAdd(); return; }
        post({ type: 'add', request: { ...a.request, kind: a.kind, asHeading: a.asHeading }, title: value });
        continueAdding = viaEnter;
        adding = null;
    }, closeAdd);
    input.addEventListener('input', () => { if (adding) adding.title = input.value; });

    const kinds = h('button', {
        class: `badge ${a.kind === 'SECTION' ? 'section' : ''}`, tabindex: -1, title: 'Kind of the new item',
        onmousedown: (e: MouseEvent) => e.preventDefault(),
        onclick: (e: MouseEvent) => {
            e.stopPropagation();
            openKindMenu(e.currentTarget as HTMLElement, a.kind, a.request.allowSection && a.asHeading !== false, k => {
                if (adding) { adding.kind = k; if (k === 'SECTION' && adding.asHeading === false) adding.asHeading = true; }
                renderList();
            });
        },
    }, a.kind === 'SECTION' ? 'Section' : kindLabel(a.kind));

    const style = a.asHeading === null ? null : h('span', { class: 'style-toggle', role: 'radiogroup', 'aria-label': 'Create as' },
        ...([false, true] as const).map(asHeading => h('button', {
            class: `seg ${headingStyle === asHeading ? 'active' : ''}`, tabindex: -1, role: 'radio', 'aria-checked': String(headingStyle === asHeading),
            title: asHeading ? 'Create as a sub-heading (### …)' : 'Create as a task-list item (- [ ] …)',
            onmousedown: (e: MouseEvent) => e.preventDefault(),
            onclick: (e: MouseEvent) => {
                e.stopPropagation();
                if (!adding) return;
                adding.asHeading = asHeading;
                if (!asHeading && adding.kind === 'SECTION') adding.kind = 'TASK';
                renderList();
            },
        }, asHeading ? '#' : '☐')));

    return h('div', { class: 'row add-row' }, indent(depth), h('span', { class: 'twisty' }),
        h('span', { class: 'check ghost' }, icon('plus')), kinds, input, style ?? '');
}

function closeAdd() {
    adding = null;
    continueAdding = false;
    renderList();
    focusList();
}

// ------------------------------------------------------------------------------------------------ kind menu

let kindMenuDone: ((kind: string) => void) | null = null;

function openKindMenu(anchor: HTMLElement, current: string, allowSection: boolean, done: (kind: string) => void) {
    if (!state) return;
    kindMenuDone = done;
    const kinds = state.kinds.filter(k => allowSection || k.name !== 'SECTION');
    kindMenu.replaceChildren(...kinds.map(k => h('button', {
        class: `kind-option k-${k.name} ${k.name === current ? 'current' : ''}`, role: 'menuitemradio',
        'aria-checked': String(k.name === current), dataset: { kind: k.name },
        onmousedown: (e: MouseEvent) => e.preventDefault(),
        onclick: () => chooseKind(k.name),
    }, h('span', { class: 'kind-dot' }), h('span', {}, k.label), k.name === current ? icon('check', 'current-mark') : '')));
    kindMenu.hidden = false;
    const r = anchor.getBoundingClientRect();
    const menuHeight = kindMenu.offsetHeight;
    const below = r.bottom + 4 + menuHeight <= window.innerHeight;
    kindMenu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - kindMenu.offsetWidth - 4))}px`;
    kindMenu.style.top = `${below ? r.bottom + 4 : Math.max(4, r.top - menuHeight - 4)}px`;
    (kindMenu.querySelector<HTMLElement>('.current') ?? kindMenu.querySelector<HTMLElement>('button'))?.focus();
}

function chooseKind(kind: string | null) {
    const done = kindMenuDone;
    closeKindMenu();
    if (kind && done) done(kind);
    const input = listEl.querySelector<HTMLInputElement>('input.inline-input');
    if (input) input.focus(); else focusList();
}

function closeKindMenu() {
    kindMenu.hidden = true;
    kindMenuDone = null;
}

kindMenu.addEventListener('keydown', e => {
    const items = [...kindMenu.querySelectorAll<HTMLElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
    else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') chooseKind(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
});
document.addEventListener('mousedown', e => {
    if (!kindMenu.hidden && !kindMenu.contains(e.target as Node)) chooseKind(null);
});
window.addEventListener('blur', () => { if (!kindMenu.hidden) closeKindMenu(); });

// ------------------------------------------------------------------------------------------------ selection & actions

function selectedRow(): Row | undefined { return rows.find(r => r.node.id === selected); }
function selectedItem(): ViewItem | undefined {
    const n = selectedRow()?.node;
    return n?.type === 'item' ? n : undefined;
}

function select(id: string | null, scroll = true) {
    if (selected !== id) {
        selected = id;
        persist();
        post({ type: 'select', id });
    }
    updateSelection(scroll);
}

function updateSelection(scroll: boolean) {
    for (const r of rows) {
        const on = r.node.id === selected;
        r.el.classList.toggle('selected', on);
        r.el.setAttribute('aria-selected', String(on));
        r.el.id = on ? 'selected-row' : '';
    }
    if (selected) listEl.setAttribute('aria-activedescendant', 'selected-row');
    else listEl.removeAttribute('aria-activedescendant');
    if (scroll) selectedRow()?.el.scrollIntoView({ block: 'nearest' });
}

function focusList() { listEl.focus({ preventScroll: true }); }

function toggle(item: ViewItem) { post({ type: 'setChecked', id: item.id, done: item.status !== 'done' }); }

function toggleCollapsed(id: string) {
    if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
    persist();
    renderList();
}

function beginEdit(id: string) {
    adding = null;
    editing = id;
    select(id);
    renderList();
}

function expandAll() { collapsed.clear(); persist(); renderList(); }

function collapseAll() {
    const visit = (n: ViewNode) => { if (n.children.length > 0) { collapsed.add(n.id); n.children.forEach(visit); } };
    state?.roots.forEach(visit);
    persist();
    renderList();
}

listEl.addEventListener('focus', () => {
    if (!selected && rows.length > 0) select(rows[0].node.id);
});

listEl.addEventListener('keydown', e => {
    if (e.target !== listEl) return;
    const i = rows.findIndex(r => r.node.id === selected);
    const row = rows[i];
    const item = row?.node.type === 'item' ? row.node : undefined;
    const mod = e.ctrlKey || e.metaKey;
    const go = (j: number) => { if (rows[j]) select(rows[j].node.id); };

    if (e.altKey && item && !mod) {
        const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowRight: 'indent', ArrowLeft: 'outdent' }[e.key] as 'up' | 'down' | 'indent' | 'outdent' | undefined;
        if (dir) { post({ type: 'move', id: item.id, direction: dir }); e.preventDefault(); }
        return;
    }
    switch (e.key) {
        case 'ArrowDown': go(i < 0 ? 0 : Math.min(rows.length - 1, i + 1)); break;
        case 'ArrowUp': go(i < 0 ? 0 : Math.max(0, i - 1)); break;
        case 'Home': go(0); break;
        case 'End': go(rows.length - 1); break;
        case 'PageDown': go(Math.min(rows.length - 1, Math.max(i, 0) + 10)); break;
        case 'PageUp': go(Math.max(0, i - 10)); break;
        case 'ArrowRight':
            if (!row) break;
            if (row.node.children.length > 0 && collapsed.has(row.node.id)) toggleCollapsed(row.node.id);
            else if (row.node.children.length > 0) go(i + 1);
            break;
        case 'ArrowLeft':
            if (!row) break;
            if (row.node.children.length > 0 && !collapsed.has(row.node.id) && !search.trim()) toggleCollapsed(row.node.id);
            else if (row.parentId) select(row.parentId);
            break;
        case ' ': if (item) toggle(item); break;
        case 'Enter': if (item && item.line > 0) post({ type: 'reveal', id: item.id }); break;
        case 'F2': if (item) beginEdit(item.id); break;
        case 'Delete': if (item) post({ type: 'delete', id: item.id }); break;
        case 'Insert': post({ type: 'requestAdd', anchorId: item?.id ?? null, asChild: e.shiftKey && !!item }); break;
        case 'Escape': if (search) setSearch(''); else return; break;
        default:
            if (mod && e.key.toLowerCase() === 's') { post({ type: 'command', command: 'specTodo.save' }); break; }
            if (mod && e.key.toLowerCase() === 'f') { searchInput.focus(); searchInput.select(); break; }
            if (e.key === '/' && !mod) { searchInput.focus(); searchInput.select(); break; }
            // Type to filter, like VS Code's tree find.
            if (e.key.length === 1 && !mod && !e.altKey && e.key.trim()) {
                setSearch(search + e.key);
                searchInput.focus();
                break;
            }
            return;
    }
    e.preventDefault();
});

// Ctrl+S anywhere in the view saves the spec (inputs included).
document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && e.target !== listEl) {
        post({ type: 'command', command: 'specTodo.save' });
        e.preventDefault();
    }
});

// ------------------------------------------------------------------------------------------------ messages

const STATUS_TEXT = { done: 'done', partial: 'partly done', open: 'not done', none: 'not tracked' } as const;
function kindLabel(name: string): string {
    return state?.kinds.find(k => k.name === name)?.label ?? name;
}

window.addEventListener('message', (event: MessageEvent<ToWebview>) => {
    const msg = event.data;
    switch (msg.type) {
        case 'state':
            state = msg.state;
            if (editing && !findNode(editing)) editing = null;
            if (adding && adding.request.anchorId && !findNode(adding.request.anchorId)) adding = null;
            render();
            break;
        case 'select':
            select(msg.id);
            if (continueAdding) {
                continueAdding = false;
                post({ type: 'requestAdd', anchorId: msg.id, asChild: false });
            } else {
                focusList();
            }
            break;
        case 'beginEdit': beginEdit(msg.id); break;
        case 'beginAdd':
            editing = null;
            adding = { request: msg.request, kind: msg.request.kind, asHeading: msg.request.asHeading, title: '' };
            if (msg.request.anchorId) select(msg.request.anchorId, false);
            renderList();
            listEl.querySelector('.add-row')?.scrollIntoView({ block: 'nearest' });
            break;
        case 'expandAll': expandAll(); break;
        case 'collapseAll': collapseAll(); break;
        case 'focusSearch': searchInput.focus(); searchInput.select(); break;
    }
});

function findNode(id: string): ViewNode | undefined {
    const stack: ViewNode[] = [...(state?.roots ?? [])];
    while (stack.length) {
        const n = stack.pop()!;
        if (n.id === id) return n;
        stack.push(...n.children);
    }
    return undefined;
}

render();
post({ type: 'ready' });

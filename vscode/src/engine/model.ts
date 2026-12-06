// Port of src/main/kotlin/com/spectotodolist/model/SpecModel.kt. Keep the two in step: spec-fixtures/ runs against both.

/** The type of a spec item (SF-2, SF-3, SF-7). */
export class ItemKind {
    static readonly EPIC = new ItemKind('EPIC', 'Epic', 'Epics', 'Epic');
    static readonly FEATURE = new ItemKind('FEATURE', 'Feature', 'Features', 'Feature');
    static readonly STORY = new ItemKind('STORY', 'Story', 'Stories', 'Story');
    static readonly TASK = new ItemKind('TASK', 'Task', 'Tasks', 'Task');
    static readonly SUBTASK = new ItemKind('SUBTASK', 'Subtask', 'Subtasks', 'Subtask');
    static readonly BUG = new ItemKind('BUG', 'Bug', 'Bugs', 'Bug');
    static readonly CHORE = new ItemKind('CHORE', 'Chore', 'Chores', 'Chore');
    static readonly MILESTONE = new ItemKind('MILESTONE', 'Milestone', 'Milestones', 'Milestone');
    static readonly SECTION = new ItemKind('SECTION', 'Section', 'Sections', null);

    /** Declaration order, as Kotlin's `ItemKind.entries`. */
    static readonly entries: readonly ItemKind[] = [
        ItemKind.EPIC, ItemKind.FEATURE, ItemKind.STORY, ItemKind.TASK, ItemKind.SUBTASK,
        ItemKind.BUG, ItemKind.CHORE, ItemKind.MILESTONE, ItemKind.SECTION,
    ];

    private constructor(
        /** Stable identifier, equal to the Kotlin enum constant name. */
        readonly name: string,
        readonly displayName: string,
        readonly pluralName: string,
        readonly prefix: string | null,
    ) {}

    static fromPrefix(word: string): ItemKind | null {
        switch (word.toLowerCase()) {
            case 'epic': return ItemKind.EPIC;
            case 'feature': return ItemKind.FEATURE;
            case 'story': return ItemKind.STORY;
            case 'task': return ItemKind.TASK;
            case 'subtask': case 'sub-task': return ItemKind.SUBTASK;
            case 'bug': return ItemKind.BUG;
            case 'chore': return ItemKind.CHORE;
            case 'milestone': return ItemKind.MILESTONE;
            default: return null;
        }
    }

    static fromName(name: string): ItemKind | null {
        return ItemKind.entries.find(k => k.name === name) ?? null;
    }

    toString(): string { return this.name; }
}

/** ATX heading. `hasCheckbox` = SF-4 `## [x] Title`. */
export interface HeadingStyle { readonly type: 'heading'; readonly level: number; readonly leading: string; readonly hasCheckbox: boolean }

/** GFM task-list line. `indent` is the leading whitespace, `marker` is `-`, `*`, `+`, `1.` … */
export interface CheckboxStyle { readonly type: 'checkbox'; readonly indent: string; readonly marker: string }

/** How an item is written in Markdown. */
export type ItemStyle = HeadingStyle | CheckboxStyle;

export const headingStyle = (level: number, leading = '', hasCheckbox = false): HeadingStyle =>
    ({ type: 'heading', level, leading, hasCheckbox });
export const checkboxStyle = (indent: string, marker: string): CheckboxStyle => ({ type: 'checkbox', indent, marker });

export enum Status { DONE = 'done', OPEN = 'open', PARTIAL = 'partial', NONE = 'none' }

/** Kotlin's `String.isBlank()`: empty or whitespace only (a CRLF document's blank line is `"\r"`). */
export const isBlank = (s: string): boolean => /^\s*$/.test(s);

/** A node in the document tree. Pre-order traversal of all nodes yields the document lines in order. */
export type SpecNode = TextLine | SpecItem;

/** An opaque line preserved byte-for-byte (SF-10). */
export class TextLine {
    parent: SpecItem | null = null;
    constructor(readonly text: string) {}
    toString(): string { return `TextLine(${this.text})`; }
}

export interface SpecItemInit {
    style: ItemStyle;
    kind: ItemKind;
    title: string;
    checked: boolean | null;
    /** Kind prefix exactly as written, e.g. `"Task: "` or `"**Bug** - "`; empty if none. */
    prefixRaw?: string;
    explicitKind?: boolean;
    originalLine?: string | null;
    sourceLine?: number;
}

/**
 * A recognised item: heading or task-list line.
 *
 * `originalLine` is the exact source text; it is re-emitted verbatim unless `modified` is set (FR-24).
 */
export class SpecItem {
    parent: SpecItem | null = null;
    readonly children: SpecNode[] = [];

    style: ItemStyle;
    kind: ItemKind;
    title: string;
    /** Own checkbox state; null when the item has no checkbox (plain heading). */
    checked: boolean | null;
    prefixRaw: string;
    /** Whether the kind was written explicitly (prefix present) rather than inferred. */
    explicitKind: boolean;
    originalLine: string | null;
    /** 0-based line number in the source text the model was parsed from; -1 for new items. */
    sourceLine: number;
    /** Character used inside the brackets when checked (`x` or `X`), preserved for round-trips. */
    checkedChar = 'x';
    /** True when the line must be regenerated on serialisation. */
    modified: boolean;

    constructor(init: SpecItemInit) {
        this.style = init.style;
        this.kind = init.kind;
        this.title = init.title;
        this.checked = init.checked;
        this.prefixRaw = init.prefixRaw ?? '';
        this.explicitKind = init.explicitKind ?? this.prefixRaw.length > 0;
        this.originalLine = init.originalLine ?? null;
        this.sourceLine = init.sourceLine ?? -1;
        this.modified = this.originalLine === null;
    }

    get isHeading(): boolean { return this.style.type === 'heading'; }
    get isCheckbox(): boolean { return this.style.type === 'checkbox'; }
    get hasOwnCheckbox(): boolean { return this.checked !== null; }

    get childItems(): SpecItem[] { return this.children.filter((c): c is SpecItem => c instanceof SpecItem); }

    *descendants(): Generator<SpecItem> {
        for (const c of this.childItems) {
            yield c;
            yield* c.descendants();
        }
    }

    /** All items that carry a checkbox: this one (if any) plus descendants. */
    checkableItems(): SpecItem[] {
        const own: SpecItem[] = this.hasOwnCheckbox ? [this] : [];
        return own.concat([...this.descendants()].filter(d => d.hasOwnCheckbox));
    }

    /** Effective status: own checkbox if present (and no checkable descendants), otherwise derived. */
    get status(): Status {
        const desc = [...this.descendants()].filter(d => d.hasOwnCheckbox);
        if (desc.length === 0) {
            return this.checked === true ? Status.DONE : this.checked === false ? Status.OPEN : Status.NONE;
        }
        const all = this.hasOwnCheckbox ? [...desc, this] : desc;
        const done = all.filter(i => i.checked === true).length;
        if (done === 0) return Status.OPEN;
        return done === all.length ? Status.DONE : Status.PARTIAL;
    }

    /** Ancestors from the root down to (excluding) this item. */
    path(): SpecItem[] {
        const out: SpecItem[] = [];
        for (let p = this.parent; p; p = p.parent) out.unshift(p);
        return out;
    }

    addChild(node: SpecNode, index: number = this.children.length): void {
        node.parent = this;
        this.children.splice(index, 0, node);
    }

    toString(): string { return `SpecItem(${this.kind} '${this.title}' checked=${this.checked})`; }
}

/** Parsed spec. `root` is a synthetic container whose children are the top-level nodes. */
export class SpecDocument {
    /** Set when items were added, removed or moved. */
    structureModified = false;

    constructor(readonly root: SpecItem, readonly lineSeparator: string, readonly trailingNewline: boolean) {}

    allItems(): SpecItem[] { return [...this.root.descendants()]; }

    get isModified(): boolean { return this.structureModified || this.allItems().some(i => i.modified); }

    progress(): [done: number, total: number] {
        const checkable = this.allItems().filter(i => i.hasOwnCheckbox);
        return [checkable.filter(i => i.checked === true).length, checkable.length];
    }

    static newRoot(): SpecItem {
        return new SpecItem({ style: headingStyle(0), kind: ItemKind.SECTION, title: '', checked: null, originalLine: '' });
    }
}

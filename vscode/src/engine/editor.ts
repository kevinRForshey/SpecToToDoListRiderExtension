// Port of src/main/kotlin/com/spectotodolist/parser/SpecEditor.kt. Keep the two in step: spec-fixtures/ runs against both.
import { CheckboxStyle, checkboxStyle, headingStyle, isBlank, ItemKind, SpecDocument, SpecItem, SpecNode, TextLine } from './model';
import { indentWidth } from './parser';
import { renderLine } from './serializer';

/**
 * Mutation operations on a SpecDocument (FR-14..FR-21a).
 *
 * Every operation keeps the tree consistent with what the parser would produce from the serialised text, so that
 * saving and re-parsing yields the same structure the user sees (AC-4).
 */
export class SpecEditor {
    constructor(readonly doc: SpecDocument) {}

    private blank(): TextLine { return new TextLine(this.doc.lineSeparator === '\r\n' ? '\r' : ''); }

    // ---------------------------------------------------------------- checking (FR-14..FR-16a)

    /** Sets `item`'s own checkbox (if any) and every checkable descendant to `done`. Returns true if anything changed. */
    setChecked(item: SpecItem, done: boolean): boolean {
        const heading = item.style.type === 'heading' ? item.style : null;
        if (heading && item.checkableItems().length === 0) {
            // FR-16a: a plain heading with nothing checkable beneath it gets its own checkbox.
            item.style = { ...heading, hasCheckbox: true };
            item.checked = done;
            item.modified = true;
            return true;
        }
        let changed = false;
        for (const it of item.checkableItems()) {
            if (it.checked !== done) {
                it.checked = done;
                if (done && it.checkedChar === ' ') it.checkedChar = 'x';
                it.modified = true;
                changed = true;
            }
        }
        return changed;
    }

    // ---------------------------------------------------------------- editing (FR-19)

    rename(item: SpecItem, newTitle: string): boolean {
        const t = sanitize(newTitle);
        if (t === item.title) return false;
        item.title = t;
        item.modified = true;
        return true;
    }

    setKind(item: SpecItem, newKind: ItemKind): boolean {
        const kind = item.isCheckbox && newKind === ItemKind.SECTION ? this.inferredKind(item) : newKind;
        if (kind === item.kind) return false;
        item.kind = kind;
        item.prefixRaw = prefixFor(kind, this.inferredKind(item));
        item.explicitKind = item.prefixRaw.length > 0;
        item.modified = true;
        return true;
    }

    // ---------------------------------------------------------------- adding (FR-17, FR-18)

    /**
     * Adds a sibling directly after `anchor` with the same structure (heading or task-list line).
     * With no anchor, adds a top-level item at the end of the document: a heading when the document has
     * top-level headings, otherwise a task-list line.
     */
    addSibling(anchor: SpecItem | null, title: string, kind: ItemKind): SpecItem {
        if (!anchor) {
            const asHeading = this.doc.root.childItems.some(i => i.isHeading);
            return this.addChild(this.doc.root, title, kind, asHeading);
        }
        const parent = anchor.parent ?? this.doc.root;
        const index = parent.children.indexOf(anchor) + 1;
        const s = anchor.style;
        const item = s.type === 'heading'
            ? newHeading(s.level, s.leading, title, kind, s.hasCheckbox)
            : newCheckbox(s.indent, s.marker, title, kind, parent.isCheckbox ? ItemKind.SUBTASK : ItemKind.TASK);
        if (anchor.isCheckbox) {
            // Keep blank lines that separated the anchor's subtree from what follows at the end of the new item.
            const trailing = takeTrailingBlanks(anchor);
            parent.addChild(item, index);
            trailing.forEach(t => item.addChild(t));
        } else {
            let at = index;
            if (!endsWithBlank(anchor)) parent.addChild(this.blank(), at++);
            parent.addChild(item, at);
            const next = parent.children[at + 1];
            if (next instanceof SpecItem && next.isHeading) item.addChild(this.blank());
        }
        this.doc.structureModified = true;
        return item;
    }

    /** Adds a child under `parent`. `asHeading` is only honoured when `parent` is a heading (or the root). */
    addChild(parent: SpecItem, title: string, kind: ItemKind, asHeading: boolean): SpecItem {
        const parentIsHeading = parent.isHeading; // root is a level-0 heading
        let item: SpecItem;
        const parentLevel = parent.style.type === 'heading' ? parent.style.level : 6;
        if (asHeading && parentIsHeading && parentLevel < 6) {
            // Appended at the end of the section, so it must not be deeper than the last sub-heading (or it would nest in it).
            const headings = parent.childItems.filter(i => i.isHeading);
            const last = headings[headings.length - 1];
            const sibling = last && last.style.type === 'heading' ? last.style : null;
            const level = sibling?.level ?? parentLevel + 1;
            item = newHeading(level, '', title, kind, sibling?.hasCheckbox ?? false);
            const trailing = lastLineOf(parent);
            if (trailing !== null && !isBlank(trailing)) parent.addChild(this.blank());
            parent.addChild(item);
        } else {
            const first = parent.childItems.find(i => i.isCheckbox);
            const existing = first && first.style.type === 'checkbox' ? first.style : null;
            const ps = parent.style;
            const style: CheckboxStyle = existing ?? (ps.type === 'checkbox'
                ? checkboxStyle(ps.indent + ' '.repeat(ps.marker.length + 1), '-')
                : checkboxStyle('', '-'));
            item = newCheckbox(style.indent, style.marker, title, kind, parent.isCheckbox ? ItemKind.SUBTASK : ItemKind.TASK);
            // Task-list lines of a heading must precede its sub-headings; insert before trailing blank lines.
            let index = parent.children.findIndex(n => n instanceof SpecItem && n.isHeading);
            if (index < 0) index = parent.children.length;
            while (index > 0) {
                const p = parent.children[index - 1];
                if (p instanceof TextLine && isBlank(p.text)) index--;
                else break;
            }
            const prev = index > 0 ? parent.children[index - 1] : undefined;
            if (prev instanceof SpecItem) {
                // After another task-list subtree: take over its trailing blank lines so the list stays tight.
                const trailing = takeTrailingBlanks(prev);
                parent.addChild(item, index);
                trailing.forEach(t => item.addChild(t));
            } else if (prev instanceof TextLine && parentIsHeading && !isBlank(prev.text)) {
                // After a paragraph: separate the new list from it.
                parent.addChild(this.blank(), index);
                parent.addChild(item, index + 1);
            } else {
                parent.addChild(item, index);
            }
        }
        this.doc.structureModified = true;
        return item;
    }

    // ---------------------------------------------------------------- deleting (FR-20)

    delete(item: SpecItem): void {
        const parent = item.parent;
        if (!parent) return;
        const index = parent.children.indexOf(item);
        const trailing = item.isCheckbox ? takeTrailingBlanks(item) : [];
        parent.children.splice(index, 1);
        [...trailing].reverse().forEach(t => parent.addChild(t, index));
        this.doc.structureModified = true;
    }

    // ---------------------------------------------------------------- moving (FR-21)

    canMove(item: SpecItem, up: boolean): boolean { return canMove(item, up); }

    move(item: SpecItem, up: boolean): boolean {
        const other = swapPartner(item, up);
        if (!other) return false;
        const parent = item.parent!;
        const [first, second] = up ? [other, item] : [item, other];
        const firstTrailing = first.isCheckbox ? takeTrailingBlanks(first) : [];
        const secondTrailing = second.isCheckbox ? takeTrailingBlanks(second) : [];
        const i = parent.children.indexOf(first);
        const j = parent.children.indexOf(second);
        parent.children[i] = second;
        parent.children[j] = first;
        // Blank lines stay where they were in the text: whatever is now first gets the old first's trailing blanks.
        firstTrailing.forEach(t => second.addChild(t));
        secondTrailing.forEach(t => first.addChild(t));
        if (first.isHeading) this.ensureHeadingSeparated(parent);
        this.doc.structureModified = true;
        return true;
    }

    /** After swapping heading sections, make sure every heading sibling is preceded by a blank line. */
    private ensureHeadingSeparated(parent: SpecItem): void {
        let i = 1;
        while (i < parent.children.length) {
            const node = parent.children[i];
            if (node instanceof SpecItem && node.isHeading) {
                const prevLast = lastLineOfNode(parent.children[i - 1]);
                if (prevLast !== null && !isBlank(prevLast)) {
                    const prev = parent.children[i - 1];
                    if (prev instanceof SpecItem) deepestLast(prev).addChild(this.blank());
                    else { parent.addChild(this.blank(), i); i++; }
                }
            }
            i++;
        }
    }

    // ---------------------------------------------------------------- indent / outdent (FR-21a)

    canIndent(item: SpecItem): boolean { return canIndent(item); }

    canOutdent(item: SpecItem): boolean { return canOutdent(item); }

    /** Makes `item` the last child of the task-list sibling directly above it. */
    indent(item: SpecItem): boolean {
        const target = indentTarget(item);
        if (!target) return false;
        const ts = target.style as CheckboxStyle;
        const firstChild = target.childItems.find(i => i.isCheckbox);
        const childIndent = firstChild && firstChild.style.type === 'checkbox'
            ? firstChild.style.indent
            : ts.indent + ' '.repeat(ts.marker.length + 1);
        const oldInferred = this.inferredKind(item);
        const parent = item.parent!;
        parent.children.splice(parent.children.indexOf(item), 1);
        target.addChild(item);
        reindent(item, indentWidth(childIndent) - indentWidth((item.style as CheckboxStyle).indent));
        this.adoptInferredKind(item, oldInferred);
        this.doc.structureModified = true;
        return true;
    }

    /** Makes `item` the next sibling of its task-list parent, after that parent's whole subtree. */
    outdent(item: SpecItem): boolean {
        if (!this.canOutdent(item)) return false;
        const parent = item.parent!;
        const grand = parent.parent;
        if (!grand) return false;
        const oldInferred = this.inferredKind(item);
        // Blank lines stay where they are in the text, as for delete / move.
        const index = parent.children.indexOf(item);
        const ownTrailing = takeTrailingBlanks(item);
        parent.children.splice(index, 1);
        [...ownTrailing].reverse().forEach(t => parent.addChild(t, index));
        const parentTrailing = takeTrailingBlanks(parent);
        grand.addChild(item, grand.children.indexOf(parent) + 1);
        parentTrailing.forEach(t => deepestLast(item).addChild(t));
        const ps = parent.style as CheckboxStyle;
        reindent(item, indentWidth(ps.indent) - indentWidth((item.style as CheckboxStyle).indent));
        this.adoptInferredKind(item, oldInferred);
        this.doc.structureModified = true;
        return true;
    }

    /** An item without an explicit kind follows the kind inferred for its new position (Task <-> Subtask). */
    private adoptInferredKind(item: SpecItem, oldInferred: ItemKind): void {
        if (item.prefixRaw.length === 0 && item.kind === oldInferred) item.kind = this.inferredKind(item);
    }

    // ---------------------------------------------------------------- helpers

    inferredKind(item: SpecItem): ItemKind {
        if (item.isHeading) return ItemKind.SECTION;
        return item.parent?.isCheckbox === true ? ItemKind.SUBTASK : ItemKind.TASK;
    }
}

/** Whether `item` can move up / down among siblings of the same structure (FR-21). */
export function canMove(item: SpecItem, up: boolean): boolean { return swapPartner(item, up) !== null; }

/** Whether `item` is a task-list line directly below another task-list sibling (FR-21a). */
export function canIndent(item: SpecItem): boolean { return indentTarget(item) !== null; }

/** Whether `item` is a task-list line nested under another task-list line (FR-21a). */
export function canOutdent(item: SpecItem): boolean { return item.isCheckbox && item.parent?.isCheckbox === true; }

function swapPartner(item: SpecItem, up: boolean): SpecItem | null {
    const parent = item.parent;
    if (!parent) return null;
    const siblings = parent.childItems.filter(i => i.isHeading === item.isHeading);
    const idx = siblings.indexOf(item);
    return siblings[up ? idx - 1 : idx + 1] ?? null;
}

/** The task-list sibling `item` would become a child of, or null when it cannot be indented. */
function indentTarget(item: SpecItem): SpecItem | null {
    if (!item.isCheckbox) return null;
    const parent = item.parent;
    if (!parent) return null;
    const prev = parent.children[parent.children.indexOf(item) - 1];
    return prev instanceof SpecItem && prev.isCheckbox ? prev : null;
}

/** Shifts the item line, all descendant lines and every non-blank owned text line by `delta` columns. */
function reindent(item: SpecItem, delta: number): void {
    const s = item.style as CheckboxStyle;
    item.style = { ...s, indent: ' '.repeat(Math.max(indentWidth(s.indent) + delta, 0)) };
    item.modified = true;
    for (let i = 0; i < item.children.length; i++) {
        const c = item.children[i];
        if (c instanceof SpecItem) {
            reindent(c, delta);
        } else if (!isBlank(c.text)) {
            const body = c.text.replace(/^[ \t]+/, '');
            const width = indentWidth(c.text);
            const line = new TextLine(' '.repeat(Math.max(width + delta, 0)) + body);
            line.parent = item;
            item.children[i] = line;
        }
    }
}

function prefixFor(kind: ItemKind, inferred: ItemKind): string {
    return kind === inferred || kind.prefix === null ? '' : `${kind.prefix}: `;
}

function newHeading(level: number, leading: string, title: string, kind: ItemKind, withCheckbox: boolean): SpecItem {
    return new SpecItem({
        style: headingStyle(level, leading, withCheckbox), kind, title: sanitize(title),
        checked: withCheckbox ? false : null, prefixRaw: prefixFor(kind, ItemKind.SECTION),
    });
}

function newCheckbox(indent: string, marker: string, title: string, kind: ItemKind, inferred: ItemKind): SpecItem {
    const k = kind === ItemKind.SECTION ? inferred : kind;
    return new SpecItem({
        style: checkboxStyle(indent, marker), kind: k, title: sanitize(title), checked: false, prefixRaw: prefixFor(k, inferred),
    });
}

function sanitize(s: string): string { return s.replace(/[\r\n]+/g, ' ').trim(); }

function deepestLast(item: SpecItem): SpecItem {
    const last = item.children[item.children.length - 1];
    return last instanceof SpecItem ? deepestLast(last) : item;
}

/** Removes blank text lines at the very end of `item`'s subtree and returns them in order. */
function takeTrailingBlanks(item: SpecItem): TextLine[] {
    const result: TextLine[] = [];
    for (;;) {
        const owner = deepestLast(item);
        const last = owner.children[owner.children.length - 1];
        if (last instanceof TextLine && isBlank(last.text)) {
            owner.children.pop();
            result.unshift(last);
        } else break;
    }
    return result;
}

function endsWithBlank(item: SpecItem): boolean {
    const last = lastLineOf(item);
    return last !== null && isBlank(last);
}

function lastLineOf(item: SpecItem): string | null {
    const last = item.children[item.children.length - 1];
    return last !== undefined ? lastLineOfNode(last) : item.originalLine;
}

function lastLineOfNode(node: SpecNode): string | null {
    if (node instanceof TextLine) return node.text;
    return lastLineOf(node) ?? renderLine(node);
}

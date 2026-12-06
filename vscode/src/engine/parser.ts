// Port of src/main/kotlin/com/spectotodolist/parser/SpecParser.kt. Keep the two in step: spec-fixtures/ runs against both.
import { checkboxStyle, headingStyle, isBlank, ItemKind, SpecDocument, SpecItem, TextLine } from './model';

// Trailing whitespace is trimmed in code, not with a lazy `(.*?)[ \t]*$`, which backtracks quadratically on long lines
// (a hostile spec could freeze the editor, since parsing runs on the extension host).
const HEADING = /^( {0,3})(#{1,6})(?:[ \t]+(.*))?$/;
const CHECKBOX = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\](?:[ \t]+(.*))?$/;
const HEADING_CHECKBOX = /^\[([ xX])\](?:[ \t]+(.*))?$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const KIND_PREFIX = new RegExp(
    '^(?:\\*\\*|__)?(epic|feature|story|task|sub-?task|bug|chore|milestone)' +
        '(?:(?:\\*\\*|__)?[ \\t]*:[ \\t]*(?:\\*\\*|__)?|[ \\t]+[-–—][ \\t]+)[ \\t]*',
    'i',
);

/** Kotlin's `trimEnd(' ', '\t')`. */
const trimSpacesEnd = (s: string): string => {
    // A loop, not /[ \t]+$/: that regex is quadratic on long runs of spaces followed by other text (NFR-3).
    let end = s.length;
    while (end > 0 && (s[end - 1] === ' ' || s[end - 1] === '\t')) end--;
    return s.slice(0, end);
};

/**
 * Parses Markdown into a SpecDocument (spec §3).
 *
 * Every source line becomes exactly one node (a SpecItem or a TextLine) and the pre-order traversal of the tree
 * reproduces the lines in order, which makes the round-trip invariant (NFR-2) hold by construction.
 */
export function parse(text: string): SpecDocument {
    const lineSeparator = text.includes('\r\n') ? '\r\n' : '\n';
    const trailingNewline = text.endsWith('\n');
    let rawLines: string[] = [];
    if (text.length > 0) {
        rawLines = text.split('\n');
        if (trailingNewline) rawLines.pop();
    }

    const root = SpecDocument.newRoot();
    const stack: SpecItem[] = [root];
    const top = (): SpecItem => stack[stack.length - 1];
    let fence: string | null = null;

    rawLines.forEach((raw, lineNo) => {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

        if (fence !== null) {
            top().addChild(new TextLine(raw));
            const m = FENCE.exec(line);
            if (m && m[1][0] === fence[0] && m[1].length >= fence.length && isBlank(line.substring(m[0].length))) {
                fence = null;
            }
            return;
        }

        const f = FENCE.exec(line);
        if (f) {
            // A fence closes any open task-list context when it is not indented under it.
            popCheckboxesForIndent(stack, indentWidth(line));
            top().addChild(new TextLine(raw));
            fence = f[1];
            return;
        }

        const h = HEADING.exec(line);
        if (h) {
            const level = h[2].length;
            while (stack.length > 1) {
                const s = top().style;
                if (s.type === 'heading' && s.level < level) break;
                stack.pop();
            }
            let content = trimSpacesEnd(h[3] ?? '');
            let checked: boolean | null = null;
            let checkedChar = 'x';
            const cb = HEADING_CHECKBOX.exec(content);
            if (cb) {
                checkedChar = cb[1];
                checked = checkedChar !== ' ';
                content = cb[2] ?? '';
            }
            const split = splitKind(content, ItemKind.SECTION);
            const item = new SpecItem({
                style: headingStyle(level, h[1], checked !== null),
                kind: split.kind, title: split.title, checked, prefixRaw: split.prefixRaw,
                originalLine: raw, sourceLine: lineNo,
            });
            if (checked === true) item.checkedChar = checkedChar;
            top().addChild(item);
            stack.push(item);
            return;
        }

        const c = CHECKBOX.exec(line);
        if (c) {
            const indent = c[1];
            popCheckboxesForIndent(stack, indentWidth(indent));
            const parent = top();
            const defaultKind = parent.isCheckbox ? ItemKind.SUBTASK : ItemKind.TASK;
            const split = splitKind(c[4] ?? '', defaultKind);
            const ch = c[3];
            const item = new SpecItem({
                style: checkboxStyle(indent, c[2]),
                kind: split.kind, title: split.title, checked: ch !== ' ', prefixRaw: split.prefixRaw,
                originalLine: raw, sourceLine: lineNo,
            });
            if (ch !== ' ') item.checkedChar = ch;
            parent.addChild(item);
            stack.push(item);
            return;
        }

        // Opaque text (SF-10). Blank lines stay with the current owner; non-blank text that is not indented deeper
        // than the open task-list item ends that item's ownership.
        if (!isBlank(line)) popCheckboxesForIndent(stack, indentWidth(line));
        top().addChild(new TextLine(raw));
    });

    return new SpecDocument(root, lineSeparator, trailingNewline);
}

/** Pops task-list items whose indentation is >= `width`; they cannot own a line at that indentation. */
function popCheckboxesForIndent(stack: SpecItem[], width: number): void {
    while (stack.length > 1) {
        const s = stack[stack.length - 1].style;
        if (s.type === 'checkbox' && indentWidth(s.indent) >= width) stack.pop();
        else break;
    }
}

/** Width of the leading whitespace, with tabs advancing to the next multiple of 4. */
export function indentWidth(s: string): number {
    let w = 0;
    for (const ch of s) {
        if (ch === ' ') w++;
        else if (ch === '\t') w += 4 - (w % 4);
        else return w;
    }
    return w;
}

export interface KindSplit { kind: ItemKind; prefixRaw: string; title: string }

export function splitKind(content: string, fallback: ItemKind): KindSplit {
    const m = KIND_PREFIX.exec(content);
    if (!m) return { kind: fallback, prefixRaw: '', title: content };
    const kind = ItemKind.fromPrefix(m[1]);
    if (!kind) return { kind: fallback, prefixRaw: '', title: content };
    const title = content.substring(m[0].length);
    if (title.length === 0 && !m[0].includes(':')) return { kind: fallback, prefixRaw: '', title: content };
    return { kind, prefixRaw: m[0], title };
}

// Port of src/main/kotlin/com/spectotodolist/parser/SpecSerializer.kt. Keep the two in step: spec-fixtures/ runs against both.
import { SpecDocument, SpecItem, TextLine } from './model';

/** Turns a SpecDocument back into text, regenerating only modified item lines (FR-24, NFR-2). */
export function serialize(doc: SpecDocument): string {
    const all = lines(doc);
    const out = all.join('\n');
    return doc.trailingNewline && all.length > 0 ? out + '\n' : out;
}

/** Lines in document order (each may end with `\r` for CRLF documents). */
export function lines(doc: SpecDocument): string[] {
    const out: string[] = [];
    const cr = doc.lineSeparator === '\r\n' ? '\r' : '';
    const visit = (item: SpecItem): void => {
        for (const child of item.children) {
            if (child instanceof TextLine) {
                out.push(child.text);
            } else {
                out.push(!child.modified && child.originalLine !== null ? child.originalLine : renderLine(child) + cr);
                visit(child);
            }
        }
    };
    visit(doc.root);
    return out;
}

/** 0-based line `item` will be on in `serialize(doc)`, or -1 if it is not in the document. */
export function lineOf(doc: SpecDocument, item: SpecItem): number {
    let line = 0;
    const visit = (parent: SpecItem): boolean => {
        for (const child of parent.children) {
            if (child === item) return true;
            line++;
            if (child instanceof SpecItem && visit(child)) return true;
        }
        return false;
    };
    return visit(doc.root) ? line : -1;
}

/** Renders an item's own line (without line terminator). */
export function renderLine(item: SpecItem): string {
    const box = item.checked === true ? `[${item.checkedChar}] ` : item.checked === false ? '[ ] ' : '';
    const s = item.style;
    const line = s.type === 'heading'
        ? s.leading + '#'.repeat(Math.min(Math.max(s.level, 1), 6)) + ' ' + box + item.prefixRaw + item.title
        : s.indent + s.marker + ' ' + box + item.prefixRaw + item.title;
    return line.trimEnd();
}

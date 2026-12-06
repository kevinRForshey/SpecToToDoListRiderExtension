import { SpecDocument, SpecItem } from './model';

/**
 * Structural dump: one line per item, indented two spaces per depth, `Kind:Title` plus ` [x]` / ` [ ]` for items
 * with their own checkbox. Same format as the Kotlin tests and the `*.outline` files in spec-fixtures/.
 */
export function outline(doc: SpecDocument): string {
    let out = '';
    const visit = (item: SpecItem, depth: number): void => {
        for (const c of item.childItems) {
            out += '  '.repeat(depth) + c.kind.displayName + ':' + c.title;
            if (c.checked !== null) out += c.checked ? ' [x]' : ' [ ]';
            out += '\n';
            visit(c, depth + 1);
        }
    };
    visit(doc.root, 0);
    return out;
}

/** A replacement of `[start, end)` (character offsets in the old text) with `text`. */
export interface OffsetEdit { start: number; end: number; text: string }

/**
 * Minimal, non-overlapping edits that turn `oldText` into `newText` (FR-24: only changed lines are touched).
 *
 * When the line count is unchanged (check, rename, retype) every differing line gets its own edit, trimmed to the
 * characters that actually differ, so checking one box replaces exactly one character (AC-2). Structural changes
 * (add, delete, move, indent) become one edit spanning the first to the last differing line.
 * Edits are returned in document order.
 */
export function computeEdits(oldText: string, newText: string): OffsetEdit[] {
    if (oldText === newText) return [];
    const oldLines = oldText.split('\n');
    const newLines = newText.split('\n');

    if (oldLines.length === newLines.length) {
        const edits: OffsetEdit[] = [];
        let offset = 0;
        for (let i = 0; i < oldLines.length; i++) {
            const a = oldLines[i];
            const b = newLines[i];
            if (a !== b) edits.push(trimmed(a, b, offset));
            offset += a.length + 1; // + '\n'
        }
        return edits;
    }

    // Different line counts: one edit, with the common prefix and suffix of the whole text left out.
    return [trimmed(oldText, newText, 0)];
}

/** One edit replacing `a` (at `offset`) with `b`, with the common prefix and suffix left out. */
function trimmed(a: string, b: string, offset: number): OffsetEdit {
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    // Never split a CRLF pair: editor positions do not exist between `\r` and `\n`.
    if (p > 0 && a[p - 1] === '\r') p--;
    let s = 0;
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    if (s > 0 && a[a.length - s] === '\n' && a[a.length - s - 1] === '\r' && s < a.length - p) s--;
    return { start: offset + p, end: offset + a.length - s, text: b.substring(p, b.length - s) };
}

/** Applies edits produced by `computeEdits` (used by tests to prove the edits are exact). */
export function applyEdits(text: string, edits: readonly OffsetEdit[]): string {
    let out = text;
    for (const e of [...edits].sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
    return out;
}

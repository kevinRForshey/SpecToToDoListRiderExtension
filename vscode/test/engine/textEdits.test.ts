import { describe, expect, it } from 'vitest';
import { applyEdits, computeEdits, ItemKind, parse, serialize, SpecEditor } from '../../src/engine';

const example = '# Spec\n\n## Feature: A\n- [x] one\n  - [x] one.a\n  - [ ] one.b\n- [ ] two\n\n## B\n';

const exact = (a: string, b: string) => {
    const edits = computeEdits(a, b);
    expect(applyEdits(a, edits)).toBe(b);
    return edits;
};

describe('computeEdits (FR-24)', () => {
    it('returns nothing for identical text', () => {
        expect(computeEdits(example, example)).toEqual([]);
    });

    it('AC-2: checking one box is a single one-character edit', () => {
        const edits = exact(example, example.replace('- [ ] one.b', '- [x] one.b'));
        expect(edits).toHaveLength(1);
        expect(edits[0].end - edits[0].start).toBe(1);
        expect(edits[0].text).toBe('x');
    });

    it('separate changed lines get separate edits and unchanged lines in between are untouched', () => {
        const doc = parse(example);
        new SpecEditor(doc).setChecked(doc.allItems().find(i => i.title === 'A')!, true);
        const edits = exact(example, serialize(doc));
        expect(edits.map(e => e.text)).toEqual(['x', 'x']); // one.b and two; one and one.a were already done
    });

    it('structural changes become one edit covering only the differing lines', () => {
        const doc = parse(example);
        new SpecEditor(doc).addSibling(doc.allItems().find(i => i.title === 'two')!, 'three', ItemKind.TASK);
        const after = serialize(doc);
        const edits = exact(example, after);
        expect(edits).toHaveLength(1);
        expect(edits[0].start).toBeGreaterThanOrEqual(example.indexOf('- [ ] two'));
    });

    it('handles deletes, CRLF and missing trailing newline', () => {
        exact('a\nb\nc', 'a\nc');
        exact('a\r\nb\r\n', 'a\r\nx\r\nb\r\n');
        exact('', '- [ ] first');
        exact('x\n', '');
    });
});

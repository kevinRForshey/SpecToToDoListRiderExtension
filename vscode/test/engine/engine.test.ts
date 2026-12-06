// Port of src/test/kotlin/com/spectotodolist/parser/SpecEngineTest.kt: same cases, same expectations.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ItemKind, outline, parse, serialize, SpecDocument, SpecEditor, SpecItem, Status } from '../../src/engine';

const example = [
    '# Product Spec',
    '',
    '## Epic: Checkout',
    'Some description that is preserved.',
    '',
    '### Feature: Payment',
    '- [x] Task: Integrate gateway',
    '  - [x] Sandbox account',
    '  - [ ] Production keys',
    '- [ ] Bug: Double charge on retry',
    '',
    '### [ ] Feature: Receipts',
    '',
].join('\n');

const find = (doc: SpecDocument, title: string): SpecItem => {
    const item = doc.allItems().find(i => i.title === title);
    if (!item) throw new Error(`no item '${title}'`);
    return item;
};
const roundTrip = (text: string) => expect(serialize(parse(text))).toBe(text);
const reparsesIdentically = (doc: SpecDocument) => {
    const text = serialize(doc);
    expect(outline(parse(text)), `model and re-parsed text diverge:\n${text}`).toBe(outline(doc));
};

/** Deterministic PRNG (mulberry32) standing in for `java.util.Random(42)`. */
function rng(seed: number) {
    let a = seed;
    const next = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return { int: (n: number) => Math.floor(next() * n), bool: () => next() < 0.5 };
}

describe('round trip (NFR-2, SF-10..SF-12)', () => {
    it('round trips the example', () => roundTrip(example));

    it('round trips odd inputs', () => {
        [
            '', '\n', '\n\n', 'no newline', '- [ ] a', '- [ ] a\n',
            '# T\r\n\r\n- [x] a\r\n  - [ ] b\r\n', '# T\r\n- [ ] a',
            '  -   [X]   spaced   \n\t- [ ] tab\n', '1. [ ] one\n2) [x] two\n',
            '```\n- [ ] not an item\n# nor a heading\n```\n- [ ] item\n',
            '~~~~md\n```\n- [ ] still code\n~~~~\n', '#NoSpace\n####### seven\n',
            '| a | b |\n|---|---|\n| - [ ] x | y |\n', '## [x] Task: done heading\n## [ ]\n## Epic:\n',
            '- [ ]\n- [x]   \n', '**Epic:** bold\n- [ ] **Bug** - thing\n',
        ].forEach(roundTrip);
    });

    it('round trips the project specs', () => {
        for (const p of [join(__dirname, '../../../SPEC.md'), join(__dirname, '../../SPEC.md')]) {
            if (existsSync(p)) roundTrip(readFileSync(p, 'utf8'));
        }
    });
});

describe('parsing (SF-1..SF-11, AC-1)', () => {
    it('parses example hierarchy and kinds', () => {
        const doc = parse(example);
        expect(outline(doc)).toBe([
            'Section:Product Spec',
            '  Epic:Checkout',
            '    Feature:Payment',
            '      Task:Integrate gateway [x]',
            '        Subtask:Sandbox account [x]',
            '        Subtask:Production keys [ ]',
            '      Bug:Double charge on retry [ ]',
            '    Feature:Receipts [ ]',
            '',
        ].join('\n'));
        expect(doc.progress()).toEqual([2, 5]);
        expect(find(doc, 'Payment').status).toBe(Status.PARTIAL);
        expect(find(doc, 'Integrate gateway').status).toBe(Status.PARTIAL);
        expect(find(doc, 'Sandbox account').status).toBe(Status.DONE);
        expect(find(doc, 'Receipts').status).toBe(Status.OPEN);
    });

    it('kind prefixes', () => {
        const doc = parse('- [ ] epic: a\n- [ ] **Story:** b\n- [ ] **Chore**: c\n- [ ] Bug - d\n- [ ] Sub-task: e\n- [ ] Tasks: f\n- [ ] Taskforce g\n');
        expect(doc.allItems().map(i => i.kind)).toEqual([
            ItemKind.EPIC, ItemKind.STORY, ItemKind.CHORE, ItemKind.BUG, ItemKind.SUBTASK, ItemKind.TASK, ItemKind.TASK,
        ]);
        expect(doc.allItems().map(i => i.title)).toEqual(['a', 'b', 'c', 'd', 'e', 'Tasks: f', 'Taskforce g']);
    });

    it('code fences hide items', () => {
        expect(parse('```\n- [ ] hidden\n```\n- [ ] shown\n').allItems().map(i => i.title)).toEqual(['shown']);
    });

    it('text ownership follows indentation', () => {
        const doc = parse('- [ ] a\n  continuation\nparagraph\n');
        expect(find(doc, 'a').children.length).toBe(1);
        expect(doc.root.children.length).toBe(2);
    });

    it('headings nest by level', () => {
        const doc = parse('# A\n### B\n## C\n#### D\n# E\n');
        expect(outline(doc)).toBe('Section:A\n  Section:B\n  Section:C\n    Section:D\nSection:E\n');
        expect(find(doc, 'A').checked).toBeNull();
        expect(find(doc, 'A').status).toBe(Status.NONE);
    });

    it('heading titles drop trailing whitespace and still round-trip', () => {
        const text = '## Epic: Billing \t \n#\t\n### Feature: Pay  \n';
        const doc = parse(text);
        expect(doc.allItems().map(i => i.title)).toEqual(['Billing', '', 'Pay']);
        expect(serialize(doc)).toBe(text);
    });
});

describe('editing (FR-14..FR-21a, AC-2..AC-4)', () => {
    it('AC-2 checking one item changes one character', () => {
        const doc = parse(example);
        expect(new SpecEditor(doc).setChecked(find(doc, 'Production keys'), true)).toBe(true);
        const out = serialize(doc);
        expect(out.length).toBe(example.length);
        expect([...example].filter((ch, i) => ch !== out[i]).length).toBe(1);
    });

    it('AC-3 unchecking a parent unchecks descendants', () => {
        const doc = parse(example);
        new SpecEditor(doc).setChecked(find(doc, 'Integrate gateway'), false);
        expect(serialize(doc)).toContain('- [ ] Task: Integrate gateway\n  - [ ] Sandbox account\n  - [ ] Production keys\n');
        expect(doc.progress()).toEqual([0, 5]);
    });

    it('checking a heading checks its own box and descendants', () => {
        const doc = parse(example);
        new SpecEditor(doc).setChecked(find(doc, 'Checkout'), true);
        expect(doc.progress()).toEqual([5, 5]);
        expect(serialize(doc)).toContain('### [x] Feature: Receipts');
    });

    it('FR-16a checking a plain heading adds its own checkbox', () => {
        const doc = parse('## Overview\nText\n### Epic: Empty\n');
        expect(new SpecEditor(doc).setChecked(find(doc, 'Overview'), true)).toBe(true);
        expect(serialize(doc)).toBe('## [x] Overview\nText\n### Epic: Empty\n');
        reparsesIdentically(doc);
    });

    it('uppercase X is preserved when untouched and when rechecked', () => {
        const doc = parse('- [X] a\n- [X] b\n');
        const e = new SpecEditor(doc);
        e.setChecked(find(doc, 'b'), false);
        e.setChecked(find(doc, 'b'), true);
        expect(serialize(doc)).toBe('- [X] a\n- [X] b\n');
    });

    it('rename and retype', () => {
        const doc = parse(example);
        const e = new SpecEditor(doc);
        e.rename(find(doc, 'Double charge on retry'), 'Double\ncharge ');
        e.setKind(find(doc, 'Double charge'), ItemKind.TASK);
        e.setKind(find(doc, 'Production keys'), ItemKind.BUG);
        e.setKind(find(doc, 'Checkout'), ItemKind.SECTION);
        const out = serialize(doc);
        expect(out).toContain('\n- [ ] Double charge\n');
        expect(out).toContain('  - [ ] Bug: Production keys\n');
        expect(out).toContain('\n## Checkout\n');
        reparsesIdentically(doc);
    });

    it('CRLF documents get CRLF on regenerated lines', () => {
        const doc = parse('# T\r\n- [ ] a\r\n');
        const e = new SpecEditor(doc);
        e.setChecked(find(doc, 'a'), true);
        e.addSibling(find(doc, 'a'), 'b', ItemKind.TASK);
        expect(serialize(doc)).toBe('# T\r\n- [x] a\r\n- [ ] b\r\n');
    });

    it('add sibling and child task-list items', () => {
        const doc = parse(example);
        const e = new SpecEditor(doc);
        e.addSibling(find(doc, 'Double charge on retry'), 'New bug', ItemKind.BUG);
        e.addChild(find(doc, 'Production keys'), 'Rotate', ItemKind.SUBTASK, false);
        e.addChild(find(doc, 'Payment'), 'Refunds', ItemKind.TASK, false);
        e.addChild(find(doc, 'Receipts'), 'Email receipt', ItemKind.TASK, false);
        expect(serialize(doc)).toBe(
            example
                .replace('  - [ ] Production keys\n', '  - [ ] Production keys\n    - [ ] Rotate\n')
                .replace('- [ ] Bug: Double charge on retry\n', '- [ ] Bug: Double charge on retry\n- [ ] Bug: New bug\n- [ ] Refunds\n')
                .replace('### [ ] Feature: Receipts\n', '### [ ] Feature: Receipts\n- [ ] Email receipt\n'),
        );
        expect(doc.isModified).toBe(true);
        reparsesIdentically(doc);
    });

    it('add child under heading with paragraph and sub-headings', () => {
        const doc = parse('## Epic: A\nIntro text.\n\n### Feature: B\n- [ ] x\n');
        const e = new SpecEditor(doc);
        e.addChild(find(doc, 'A'), 'direct task', ItemKind.TASK, false);
        e.addChild(find(doc, 'A'), 'C', ItemKind.FEATURE, true);
        expect(serialize(doc)).toBe('## Epic: A\nIntro text.\n\n- [ ] direct task\n\n### Feature: B\n- [ ] x\n\n### Feature: C\n');
        reparsesIdentically(doc);
    });

    it('add heading sibling and top-level item', () => {
        const doc = parse(example);
        const e = new SpecEditor(doc);
        e.addSibling(find(doc, 'Payment'), 'Shipping', ItemKind.FEATURE);
        e.addSibling(null, 'Appendix', ItemKind.SECTION);
        reparsesIdentically(doc);
        const out = serialize(doc);
        expect(out).toContain('- [ ] Bug: Double charge on retry\n\n### Feature: Shipping\n\n### [ ] Feature: Receipts\n');
        expect(out.endsWith('\n# Appendix\n')).toBe(true);

        const empty = parse('');
        new SpecEditor(empty).addSibling(null, 'first', ItemKind.TASK);
        expect(serialize(empty)).toBe('- [ ] first');
    });

    it('delete keeps separating blank lines', () => {
        const doc = parse(example);
        const e = new SpecEditor(doc);
        e.delete(find(doc, 'Double charge on retry'));
        e.delete(find(doc, 'Integrate gateway'));
        expect(serialize(doc)).toBe(
            '# Product Spec\n\n## Epic: Checkout\nSome description that is preserved.\n\n### Feature: Payment\n\n### [ ] Feature: Receipts\n',
        );
        e.delete(find(doc, 'Checkout'));
        expect(serialize(doc)).toBe('# Product Spec\n\n');
    });

    it('move task-list items and headings', () => {
        const doc = parse(example);
        const e = new SpecEditor(doc);
        expect(e.canMove(find(doc, 'Integrate gateway'), true)).toBe(false);
        expect(e.move(find(doc, 'Double charge on retry'), true)).toBe(true);
        expect(serialize(doc)).toContain(
            '### Feature: Payment\n- [ ] Bug: Double charge on retry\n- [x] Task: Integrate gateway\n  - [x] Sandbox account\n  - [ ] Production keys\n\n### [ ] Feature: Receipts',
        );
        reparsesIdentically(doc);

        expect(e.move(find(doc, 'Payment'), false)).toBe(true);
        expect(serialize(doc)).toContain('preserved.\n\n### [ ] Feature: Receipts\n\n### Feature: Payment\n- [ ] Bug');
        reparsesIdentically(doc);
        expect(e.canMove(find(doc, 'Payment'), false)).toBe(false);
    });

    it('FR-21a indent and outdent task-list items', () => {
        const text = '## Plan\n- [ ] A\n  note for A\n- [x] B\n  continued B\n  - [ ] B1\n- [ ] C\n';
        const doc = parse(text);
        const e = new SpecEditor(doc);
        expect(e.canIndent(find(doc, 'A'))).toBe(false);
        expect(e.canOutdent(find(doc, 'A'))).toBe(false);

        expect(e.indent(find(doc, 'B'))).toBe(true);
        expect(serialize(doc)).toBe('## Plan\n- [ ] A\n  note for A\n  - [x] B\n    continued B\n    - [ ] B1\n- [ ] C\n');
        expect(find(doc, 'B').kind).toBe(ItemKind.SUBTASK);
        reparsesIdentically(doc);

        expect(e.outdent(find(doc, 'B'))).toBe(true);
        expect(serialize(doc)).toBe(text);
        expect(find(doc, 'B').kind).toBe(ItemKind.TASK);
        reparsesIdentically(doc);
    });

    it('FR-21a outdent goes after the parent subtree and keeps explicit kinds', () => {
        const doc = parse('- [ ] P\n  - [ ] Bug: X\n  - [ ] Y\n\n- [ ] Q\n');
        expect(new SpecEditor(doc).outdent(find(doc, 'X'))).toBe(true);
        expect(serialize(doc)).toBe('- [ ] P\n  - [ ] Y\n- [ ] Bug: X\n\n- [ ] Q\n');
        expect(find(doc, 'X').kind).toBe(ItemKind.BUG);
        reparsesIdentically(doc);
    });

    it('FR-21a indent is blocked by paragraph text and headings', () => {
        const doc = parse('- [ ] A\n\nParagraph\n\n- [ ] B\n## H\n');
        const e = new SpecEditor(doc);
        expect(e.canIndent(find(doc, 'B'))).toBe(false);
        expect(e.canIndent(find(doc, 'H'))).toBe(false);
    });

    it('AC-4 random edit sequences stay consistent with re-parse', () => {
        const r = rng(42);
        for (let run = 0; run < 200; run++) {
            const doc = parse(example);
            const e = new SpecEditor(doc);
            for (let step = 0; step < 8; step++) {
                const items = doc.allItems();
                const target: SpecItem | undefined = items[items.length === 0 ? 0 : r.int(items.length)];
                switch (r.int(9)) {
                    case 0: if (target) e.setChecked(target, r.bool()); break;
                    case 1: if (target) e.rename(target, `renamed ${r.int(100)}`); break;
                    case 2: if (target) e.setKind(target, ItemKind.entries[r.int(ItemKind.entries.length)]); break;
                    case 3: e.addSibling(target ?? null, `sib ${r.int(100)}`, ItemKind.TASK); break;
                    case 4: e.addChild(target ?? doc.root, `child ${r.int(100)}`, ItemKind.FEATURE, r.bool()); break;
                    case 5: if (target) e.delete(target); break;
                    case 6: if (target) e.move(target, r.bool()); break;
                    case 7: if (target) e.indent(target); break;
                    case 8: if (target) e.outdent(target); break;
                }
                reparsesIdentically(doc);
            }
        }
    });
});

describe('performance (NFR-3)', () => {
    it('parses 5000 lines quickly', () => {
        let text = '';
        for (let i = 0; i < 270; i++) {
            text += `## Epic: E${i}\n\nDescription line\n\n### Feature: F${i}\n`;
            for (let j = 0; j < 14; j++) text += j % 3 === 0 ? `- [ ] Task ${j}\n` : `  - [x] Sub ${j}\n`;
        }
        expect(text.split('\n').length).toBeGreaterThanOrEqual(5000);
        parse(text); // warm-up
        const start = performance.now();
        const doc = parse(text);
        const ms = performance.now() - start;
        expect(serialize(doc)).toBe(text);
        expect(ms, `took ${ms} ms`).toBeLessThan(100);
        expect(doc.allItems().find(i => i.isCheckbox)!.style.type).toBe('checkbox');
    });

    /** A hostile spec must not freeze the editor: a long whitespace run inside a heading once made its regex quadratic. */
    it('pathological long lines parse in linear time', () => {
        const heading = '# a' + ' '.repeat(40_000) + 'b';
        const task = '- [ ] ' + 'Task: '.repeat(20_000) + ' \t'.repeat(20_000) + 'x';
        const text = `${heading}\n${task}\n` + '  '.repeat(100_000) + '\n';
        const start = performance.now();
        const doc = parse(text);
        const ms = performance.now() - start;
        expect(serialize(doc)).toBe(text);
        expect(ms, `took ${ms} ms`).toBeLessThan(500);
    });
});

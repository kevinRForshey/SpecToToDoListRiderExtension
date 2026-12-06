// Runs the shared fixtures in ../spec-fixtures (format: spec-fixtures/README.md). The Kotlin engine runs the same
// files in SpecFixturesTest.kt, so both engines are held to identical expectations.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ItemKind, outline, parse, serialize, SpecDocument, SpecEditor, SpecItem } from '../../src/engine';

const dir = join(__dirname, '../../../spec-fixtures');
const read = (name: string) => readFileSync(join(dir, name), 'utf8');

function find(doc: SpecDocument, title: string): SpecItem {
    const item = doc.allItems().find(i => i.title === title);
    if (!item) throw new Error(`no item titled '${title}'`);
    return item;
}

function kind(name: string): ItemKind {
    const k = ItemKind.fromName(name);
    if (!k) throw new Error(`unknown kind '${name}'`);
    return k;
}

function apply(doc: SpecDocument, line: string): void {
    const [op, ...args] = line.split(' | ').map(s => s.trim());
    const e = new SpecEditor(doc);
    switch (op) {
        case 'check': e.setChecked(find(doc, args[0]), args[1] === 'true'); break;
        case 'rename': e.rename(find(doc, args[0]), args[1]); break;
        case 'kind': e.setKind(find(doc, args[0]), kind(args[1])); break;
        case 'addSibling': e.addSibling(args[0] === '*' ? null : find(doc, args[0]), args[1], kind(args[2])); break;
        case 'addChild': e.addChild(args[0] === '*' ? doc.root : find(doc, args[0]), args[1], kind(args[2]), args[3] === 'heading'); break;
        case 'delete': e.delete(find(doc, args[0])); break;
        case 'move': e.move(find(doc, args[0]), args[1] === 'up'); break;
        case 'indent': e.indent(find(doc, args[0])); break;
        case 'outdent': e.outdent(find(doc, args[0])); break;
        default: throw new Error(`unknown operation '${op}'`);
    }
}

const files = readdirSync(dir);
const inputs = files.filter(f => f.endsWith('.md') && !f.endsWith('.expected.md') && f !== 'README.md');

describe('shared spec fixtures', () => {
    it('finds the fixtures', () => expect(inputs.length).toBeGreaterThan(5));

    for (const input of inputs) {
        const name = input.slice(0, -'.md'.length);

        it(`${input} round-trips`, () => {
            const text = read(input);
            expect(serialize(parse(text))).toBe(text);
        });

        if (existsSync(join(dir, `${name}.outline`))) {
            it(`${name}.outline`, () => expect(outline(parse(read(input)))).toBe(read(`${name}.outline`)));
        }

        for (const ops of files.filter(f => f.startsWith(`${name}.`) && f.endsWith('.ops'))) {
            const kase = ops.slice(0, -'.ops'.length);
            it(ops, () => {
                const doc = parse(read(input));
                read(ops).split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#')).forEach(l => apply(doc, l));
                const out = serialize(doc);
                expect(out).toBe(read(`${kase}.expected.md`));
                expect(outline(parse(out))).toBe(outline(doc));
            });
        }
    }
});

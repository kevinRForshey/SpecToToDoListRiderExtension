/** The spec engine: pure TypeScript, no VS Code dependency (NFR-1). */
export * from './model';
export { parse, indentWidth, splitKind } from './parser';
export { serialize, lines, lineOf, renderLine } from './serializer';
export { SpecEditor, canMove, canIndent, canOutdent } from './editor';
export { computeEdits, applyEdits, type OffsetEdit } from './textEdits';
export { outline } from './outline';

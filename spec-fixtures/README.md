# Shared spec-engine fixtures

The Rider plugin (Kotlin) and the VS Code extension (TypeScript) each have their own copy of the spec engine
(parser, serializer, editor). These files are run by **both** test suites so the two copies can't drift apart:

- Kotlin: `src/test/kotlin/com/spectotodolist/parser/SpecFixturesTest.kt` (`./gradlew test`)
- TypeScript: `vscode/test/engine/fixtures.test.ts` (`cd vscode && npm test`)

A parser or editor change must pass here on both sides.

Files are byte-exact (`.gitattributes` turns off line-ending conversion), so CRLF cases stay CRLF.

## Format

| File | Meaning |
|---|---|
| `<name>.md` | An input spec. Every input must round-trip unchanged: `serialize(parse(text)) == text` (NFR-2). |
| `<name>.outline` | Optional. The expected parsed structure: one line per item, two spaces per depth, `Kind:Title`, plus ` [x]` / ` [ ]` for items with their own checkbox. |
| `<name>.<case>.ops` | Optional. Edit operations applied in order to the parsed `<name>.md`. |
| `<name>.<case>.expected.md` | Required with an `.ops` file. The exact text after the operations. The result must also re-parse to the same structure as the edited model (AC-4). |

## Operations

One per line, fields separated by ` | `. Blank lines and lines starting with `#` are ignored. Items are found by
title (first match in document order), so titles used in operations must be unique. `*` means "no item": no anchor
for `addSibling`, the document root for `addChild`. Kinds use the constant names `EPIC`, `FEATURE`, `STORY`, `TASK`,
`SUBTASK`, `BUG`, `CHORE`, `MILESTONE`, `SECTION`.

```
check      | <title> | true / false
rename     | <title> | <new title>
kind       | <title> | <KIND>
addSibling | <title or *> | <new title> | <KIND>
addChild   | <title or *> | <new title> | <KIND> | heading / task
delete     | <title>
move       | <title> | up / down
indent     | <title>
outdent    | <title>
```

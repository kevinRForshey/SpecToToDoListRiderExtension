# Spec ToDo List for VS Code

A [Kode With Kevin](https://github.com/kevinRForshey) (KWK) extension. It's the VS Code version of the
[Spec To ToDo List](../README.md) plugin for Rider.

Write your plan as a Markdown spec, and the extension turns it into a ToDo list you can check off and edit. The spec
file is the single source of truth: every change you make in the list is written back into the Markdown.

## What it does

Open a Markdown file and click **Open as ToDo List** in the editor title bar (or right-click it in the Explorer, or
run **Spec ToDo: Open as ToDo List**). The list appears in the **Spec ToDo** view in the activity bar.

- Headings become groups: `## Epic: Billing`, `### Feature: Invoices` (a heading can have its own checkbox:
  `#### [ ] Task: …`).
- GFM task-list lines become checkable items: `- [ ] Task: …`, `- [x] Bug: …`, nested by indentation.
  The extension recognises the Epic, Feature, Story, Task, Subtask, Bug, Chore and Milestone kinds from the prefix.
- Check items off with the checkbox or `Space`. Checking a group checks everything inside it.
- Show the list as a hierarchy or **grouped by kind**, filter it to All, Open or Done items, and see overall progress.
- Add, add a child, edit the title or kind, delete, move up / down, and indent / outdent items.
- Click an item to show its line in the spec.

### Changes and saving

Changes from the list go straight into the spec's editor buffer, using minimal edits. The rest of the file stays
byte-for-byte the same. Until you save, the file shows as modified like any other unsaved edit:

- **Save** (`Ctrl+S` in the list, or the save button) writes the changes to disk.
- **Undo** in the editor undoes one action at a time.
- **Revert** discards all unsaved changes.
- Turn on **Auto-save** (`specTodo.autoSave`) to write every change at once.

Edits you type in the spec show up in the list straight away.

### Keys (while the list has focus)

| Key | Action |
|---|---|
| `Space` | Toggle done |
| `Insert` / `Shift+Insert` | Add item / Add child |
| `F2` | Edit |
| `Delete` | Delete |
| `Alt+↑` / `Alt+↓` | Move up / down |
| `Alt+→` / `Alt+←` | Indent / outdent |
| `Ctrl+S` | Save |

## How it differs from the Rider plugin

The behaviour is the same apart from a few platform limits: checkboxes are two-state (a partly done group shows a
half-filled icon), done items are greyed rather than struck through, and pending changes are simply the unsaved
editor buffer. See [SPEC.md](SPEC.md) for the full list.

## Development

Needs Node 22 or newer.

```sh
npm ci
npm run lint              # type check
npm test                  # engine unit tests + shared spec-fixtures (vitest)
npm run test:integration  # runs the extension inside VS Code (downloads VS Code once)
npm run package           # builds spec-todo-list-<version>.vsix
```

Install the `.vsix` with **Extensions: Install from VSIX…**.

The engine in `src/engine/` is a port of the Kotlin engine. Both versions run the cases in
[`../spec-fixtures/`](../spec-fixtures/README.md). When you change parsing or editing behaviour, change both engines
and add a fixture.

## License

Copyright 2026 Kode With Kevin (KWK). Licensed under the [Apache License, Version 2.0](../LICENSE).

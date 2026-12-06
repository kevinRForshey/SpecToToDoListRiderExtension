# SpecToToDoList — VS Code Extension Specification

The VS Code extension implements the same product as the Rider plugin. The root [SPEC.md](../SPEC.md) is the
source of truth for the spec format (§3), the requirements (FR-*, NFR-*) and the acceptance criteria (AC-*). This
file only records where VS Code differs and tracks the port.

## 1. Differences from the Rider plugin

- VS-1: **Pending changes live in the document buffer.** Every action in the list is applied straight to the
  spec's text buffer as minimal edits (FR-24). The buffer's unsaved state is the "pending" state, so the editor tab
  shows the dirty dot, and VS Code's Save, Revert File and Undo all work as usual. Replaces FR-22 (the view's
  description shows `●` instead of `*`) and FR-25 (each action is its own undo step, not one per save).
- VS-2: **No external-change banner (FR-5 is dropped).** The list always shows the buffer. VS Code follows disk
  changes for clean buffers and asks about conflicts for dirty ones itself. If the buffer changes between showing an
  item and acting on it, the action is ignored (the tree has already refreshed).
- VS-3: **Checkboxes are two-state.** VS Code tree checkboxes cannot be tri-state. A partly done group (FR-9) shows
  an unchecked box, a half-filled status icon and its `done/total` counter.
- VS-4: **Done items are greyed, not struck through (FR-8).** VS Code tree labels cannot be struck through.
- VS-5: **Progress is text only (FR-11).** The view description shows `N of M done (P%)`; there is no progress bar.
- VS-6: **Navigation (FR-12).** A single click or `Enter` shows the item's line without moving focus out of the
  list. **Go to Line** is in the context menu.
- VS-7: **Speed search (FR-13a)** is VS Code's built-in tree find (type in the list, or `Ctrl+Alt+F`).
- VS-8: **Add / Edit use quick input** instead of a dialog: title, then kind, then (Add Child under a heading)
  sub-heading or task-list line.
- VS-9: **Keys** (only while the list has focus): `Space` toggle, `Insert` add, `Shift+Insert` add child, `F2` edit,
  `Delete` delete, `Alt+↑/↓` move, `Alt+→/←` indent / outdent (Rider uses `Tab` / `Shift+Tab`; VS Code keeps
  `Tab` for focus navigation), `Ctrl+S` save.
- VS-10: **Settings.** `specTodo.autoSave` (default off) is a normal setting; the toggle in the view menu writes it to
  the workspace (FR-26). The active spec, filter and view mode are kept in workspace state (FR-3).
- VS-11: **Engine (NFR-1).** The engine is a TypeScript port of the Kotlin one (`src/engine/`, no `vscode` import).
  Both engines run the shared cases in [`../spec-fixtures/`](../spec-fixtures/README.md), so they cannot drift.
- VS-12: Single workspace folder only. A multi-root workspace uses one active spec for the whole window.

## 2. Architecture

```
src/engine/          model, parser, serializer, editor (ports of the Kotlin files), textEdits, outline
src/specSession.ts   active spec, parse-on-change, mutate (engine op → minimal WorkspaceEdit), save, revert
src/specTreeProvider.ts  TreeDataProvider + FileDecorationProvider (hierarchy / by-kind, filter, badges)
src/prompts.ts       quick-input replacements for ItemEditDialog
src/extension.ts     commands, context keys, view header
```

Data flow: buffer text → `parse` → model → tree. A tree action runs a `SpecEditor` op on the model, serialises
it, diffs old and new text with `computeEdits` and applies the result as one `WorkspaceEdit`. The buffer change
re-parses the model and refreshes the tree.

## 3. Implementation Plan

### Epic: VS Code Extension

#### Feature: Engine port
- [x] Task: Scaffold `vscode/` (TypeScript, esbuild, vitest)
- [x] Task: Port model, parser, serializer and editor from Kotlin (NFR-1, NFR-2)
- [x] Task: Port the 27 engine tests (AC-1..AC-4)
- [x] Task: Minimal text edits from old/new text, never splitting CRLF (FR-24)
- [x] Task: Shared `spec-fixtures/` with a runner on both the Kotlin and the TypeScript side

#### Feature: Read-only list
- [x] Task: Activity bar view, welcome content, Open as ToDo List in editor title / explorer / palette (FR-1, FR-2)
- [x] Task: Remember the active spec per workspace (FR-3)
- [x] Task: Hierarchy and Group-by-Kind views with badges, counters and kind colours (FR-6..FR-9, VS-3, VS-4)
- [x] Task: Filter All / Open / Done and the progress header (FR-10, FR-11)
- [x] Task: Click to show the line, Expand All, stable ids across reloads (FR-12, FR-13)
- [x] Task: Live reload from the buffer and from disk (FR-4, AC-6)

#### Feature: Checking off
- [x] Task: Checkbox, Space, Mark Done / Not Done with propagation (FR-14..FR-16b)
- [x] Task: Save, Revert and the auto-save setting (FR-23, FR-26, FR-27, VS-1, VS-10)
- [x] Task: Read-only spec shows an error and keeps the change (FR-28)

#### Feature: Editing
- [x] Task: Add, Add Child, Edit, Delete with confirmation (FR-17..FR-20, VS-8)
- [x] Task: Move Up / Down, Indent / Outdent (FR-21, FR-21a)
- [x] Task: Keybindings while the list has focus (VS-9)

#### Feature: Release
- [x] Task: Integration tests in VS Code for AC-1..AC-6
- [x] Task: CI workflow for the extension
- [x] Task: README and `npm run package` producing a `.vsix`
- [ ] Task: Screenshots for the README
- [ ] Chore: Choose the Marketplace / Open VSX publisher id and publish

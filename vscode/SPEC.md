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
- VS-3: **The list is a webview, so it matches the Rider tree (FR-8, FR-9, FR-11).** Real checkboxes, tri-state on
  partly done groups (FR-9); done items are struck through and greyed (FR-8); the header shows `N of M done`, the
  percentage and a progress bar (FR-11), plus a mini bar and `done/total` per group. Colours come from the VS Code
  theme (light, dark and high contrast) and the contributed `specTodo.kind.*` colours.
- VS-4: **Unsaved bar.** While the buffer is dirty the header shows an *Unsaved* bar with **Revert** and **Save**;
  with auto-save on it shows an *Auto-save* pill instead (VS-1, FR-22, FR-23).
- VS-5: **Search (FR-13a).** A filter box in the toolbar (focus with `Ctrl+F` or `/`, or just start typing in the
  list) keeps the matching items and their parents and highlights the match; `Esc` clears it.
- VS-6: **Navigation (FR-12).** A click only selects; it does not open the editor. `Enter`, the row's *Go to Line*
  button or the context menu shows the item's line. Double-clicking a title renames it instead (FR-19).
- VS-7: **Context menu.** Right-clicking a row shows VS Code's native menu (`webview/context`); the row passes its id
  and move/indent flags through `data-vscode-context`, so the commands work on the clicked row.
- VS-8: **Add and Edit are inline** instead of a dialog (FR-17..FR-19). Rename edits the title in the row. Add /
  Add Child opens an input row with a kind badge (click to change the kind) and, under a heading, a toggle between a
  sub-heading and a task-list line. `Enter` adds and opens another row after the new item, `Esc` closes it. Clicking
  a kind badge on any row changes that item's kind.
- VS-9: **Keys** (handled in the webview while the list has focus): `↑/↓`, `Home/End`, `PageUp/PageDown` select;
  `→/←` expand / collapse or go to parent; `Space` toggle; `Enter` go to line; `F2` rename; `Delete` delete;
  `Insert` add, `Shift+Insert` add child; `Alt+↑/↓` move; `Alt+→/←` indent / outdent (Rider uses `Tab` /
  `Shift+Tab`; `Tab` stays focus navigation); `Ctrl+S` save; `Ctrl+F` or `/` search.
- VS-10: **Settings.** `specTodo.autoSave` (default off) is a normal setting; the toggle in the view menu writes it to
  the workspace (FR-26). The active spec, filter and view mode are kept in workspace state (FR-3).
- VS-11: **Engine (NFR-1).** The engine is a TypeScript port of the Kotlin one (`src/engine/`, no `vscode` import).
  Both engines run the shared cases in [`../spec-fixtures/`](../spec-fixtures/README.md), so they cannot drift.
- VS-12: Single workspace folder only. A multi-root workspace uses one active spec for the whole window.
- VS-13: **The list lives in the secondary (right) side bar** in its own *Spec ToDo* container, next to the editor
  rather than in it. Needs VS Code 1.106 or later (`viewsContainers.secondarySidebar`). Users can drag it elsewhere.

## 2. Architecture

```
src/engine/          model, parser, serializer, editor (ports of the Kotlin files), textEdits, outline
src/specSession.ts   active spec, parse-on-change, mutate (engine op → minimal WorkspaceEdit), save, revert
src/specListModel.ts list nodes (hierarchy / by-kind, filter, stable ids) and their plain-data view; no vscode import
src/specListView.ts  WebviewViewProvider: HTML + CSP, ready handshake, message passing
src/webview/         protocol.ts (messages, shared types) and main.ts (the list UI, bundled to dist/webview.js)
media/list.css       list styles, built on the theme's CSS variables
src/extension.ts     commands, context keys, webview message handling
scripts/ui-test.mjs  automated UI run in a real VS Code (Playwright), saves screenshots
```

Data flow: buffer text → `parse` → model → `SpecListModel` → `ViewState` message → webview. A tree action runs a `SpecEditor` op on the model, serialises
it, diffs old and new text with `computeEdits` and applies the result as one `WorkspaceEdit`. The buffer change
re-parses the model and posts a new state to the webview, which keeps its selection, collapsed
groups and search text (ids are stable across re-parses).

## 3. Implementation Plan

### Epic: VS Code Extension

#### Feature: Engine port
- [x] Task: Scaffold `vscode/` (TypeScript, esbuild, vitest)
- [x] Task: Port model, parser, serializer and editor from Kotlin (NFR-1, NFR-2)
- [x] Task: Port the 27 engine tests (AC-1..AC-4)
- [x] Task: Minimal text edits from old/new text, never splitting CRLF (FR-24)
- [x] Task: Shared `spec-fixtures/` with a runner on both the Kotlin and the TypeScript side

#### Feature: Read-only list
- [x] Task: Side bar view, welcome content, Open as ToDo List in editor title / explorer / palette (FR-1, FR-2)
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

#### Feature: Webview list in the secondary side bar
- [x] Task: Secondary side bar container and webview view (VS-13)
- [x] Task: Checkboxes (tri-state), strike-through, progress bar, theme colours (VS-3)
- [x] Task: Unsaved bar with Save / Revert, auto-save pill (VS-4)
- [x] Task: Search box with highlighting (VS-5)
- [x] Task: Click selects, Enter / button / menu goes to the line (VS-6)
- [x] Task: Native context menu for rows (VS-7)
- [x] Task: Inline rename, inline add with kind picker, kind menu on badges (VS-8)
- [x] Task: Keyboard handling and ARIA tree roles in the webview (VS-9)
- [x] Bug: Quadratic trailing-space trim in the TypeScript parser (NFR-3)

#### Feature: Release
- [x] Task: Integration tests in VS Code for AC-1..AC-6
- [x] Task: CI workflow for the extension
- [x] Task: README and `npm run package` producing a `.vsix`
- [x] Task: Automated UI run with screenshots (`npm run test:ui`)
- [ ] Task: Screenshots for the README
- [ ] Chore: Choose the Marketplace / Open VSX publisher id and publish

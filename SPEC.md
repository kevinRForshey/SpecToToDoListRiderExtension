# SpecToToDoList — Rider Plugin Specification

Status: Draft v1 · Owner: Kevin Forshey · Target: JetBrains Rider 2026.3+ (works in any IntelliJ-based IDE)

This document is the single source of truth for the SpecToToDoList plugin. Development is
spec-driven: every requirement has an ID, every implementation task below traces back to one
or more requirement IDs, and tasks are checked off here as they are completed. The
"Implementation Plan" section is itself written in the spec format defined in §3, so the
plugin can open this very file as its own ToDo list.

---

## [ ] 1. Overview

SpecToToDoList turns a Markdown specification document into an interactive, hierarchical
ToDo list inside the IDE. Users see which items are done and which are not, check and uncheck
items, edit the list (add, rename, retype, delete, reorder), and save — at which point the
changes are written back into the spec document with minimal, surgical text edits.

### 1.1 Goals

- G1: Make the spec itself the task tracker — no separate database, no hidden state.
- G2: Lossless round-tripping — anything the plugin does not understand is preserved byte-for-byte.
- G3: Group work by Epic, Feature, Story, Task, Subtask, Bug, etc.
- G4: Feel native in Rider (tool window, tree, toolbar, undo, themes).

### 1.2 Non-Goals (v1)

- Syncing with external trackers (Jira, GitHub Issues, YouTrack).
- Formats other than Markdown (`.md`, `.markdown`).
- Multiple specs open simultaneously in one tool window (one active spec per project).
- Indent / outdent of headings (changing heading levels). Task-list items can be indented / outdented (FR-21a).

---

## 2. Glossary

| Term | Meaning |
|------|---------|
| Spec | A Markdown file containing headings and GFM task-list items. |
| Item | A heading or a task-list (checkbox) line recognised by the parser. |
| Group | An item that has child items (typically an Epic or Feature heading). |
| Kind | The type of an item: Epic, Feature, Story, Task, Subtask, Bug, Chore, Milestone, Section. |
| Pending changes | Edits made in the UI that have not yet been written to the spec. |

---

## 3. Spec Format (what the parser understands)

### 3.1 Headings → groups

- SF-1: ATX headings (`#` … `######`, up to 3 leading spaces) are items. Heading level defines nesting:
  a heading belongs to the nearest preceding heading with a lower level.
- SF-2: A heading may carry a kind prefix: `## Epic: Billing`, `### Feature: Invoices`.
  Recognised prefixes (case-insensitive, optionally bold, separated by `:` or ` - `):
  `Epic`, `Feature`, `Story`, `Task`, `Subtask`/`Sub-task`, `Bug`, `Chore`, `Milestone`.
- SF-3: A heading without a kind prefix has kind **Section**.
- SF-4: A heading may carry its own checkbox: `#### [x] Task: Wire up DI`. Such a heading is
  checkable on its own. A heading without a checkbox derives its status from its descendants.

### 3.2 Task-list lines → checkable items

- SF-5: A GFM task-list line `- [ ] text` / `- [x] text` (bullets `-`, `*`, `+` or ordered `1.` / `1)`;
  `x` or `X` = done) is a checkable item.
- SF-6: A task-list line may carry a kind prefix exactly like headings (`- [ ] Bug: crash on save`).
- SF-7: Without a prefix, a task-list line directly under a heading (or at document root) has kind
  **Task**; one nested under another task-list line has kind **Subtask**.
- SF-8: Nesting of task-list lines is defined by indentation: a line is a child of the nearest
  preceding task-list line with strictly smaller indentation.
- SF-9: A task-list line is a child of the heading whose section it appears in.

### 3.3 Everything else

- SF-10: All other lines (prose, tables, plain bullets, blank lines, HTML, etc.) are opaque text and are
  preserved exactly. They are owned by the nearest enclosing item so that deleting or moving an item
  carries its description text with it.
- SF-11: Lines inside fenced code blocks (```` ``` ```` or `~~~`) are never parsed as items.
- SF-12: Line endings (`\n` vs `\r\n`) and the presence/absence of a trailing newline are preserved.

### 3.4 Example

```markdown
# Product Spec

## Epic: Checkout
Some description that is preserved.

### Feature: Payment
- [x] Task: Integrate gateway
  - [x] Sandbox account
  - [ ] Production keys
- [ ] Bug: Double charge on retry

### [ ] Feature: Receipts
```

---

## 4. Functional Requirements

### 4.1 Loading

- FR-1: The user can choose the active spec via a file chooser (Markdown files only).
- FR-2: The user can open the currently edited Markdown file as the active spec via an editor /
  project-view context action **"Open as ToDo List"**.
- FR-3: The active spec path is remembered per project and reloaded when the project opens.
- FR-4: When the spec document changes outside the tool window (editor typing, VCS update, disk change)
  and there are no pending changes, the list reloads automatically.
- FR-5: When the spec changes externally while there are pending changes, the tool window shows a warning
  banner offering **Reload (discard mine)**; saving overwrites the external change.

### 4.2 Viewing

- FR-6: Items are displayed in a tree mirroring the spec hierarchy (Hierarchy mode).
- FR-7: Items can alternatively be grouped by kind — Epics, Features, Stories, Tasks, … (Group-by-Kind mode),
  where each item shows its parent path as secondary text.
- FR-8: Each item shows a checkbox, a kind badge/icon, and its title. Done items are rendered struck-through/greyed.
- FR-9: Groups show a tri-state checkbox (all done / some done / none done) and a `done/total` counter.
- FR-10: A filter shows **All**, **Open only**, or **Done only** items (groups are shown when they contain a match).
- FR-11: A header shows overall progress: `N of M done (P%)` with a progress bar.
- FR-12: Double-clicking an item (or pressing Enter / F4) navigates to its line in the spec editor.
- FR-13: Expand All / Collapse All actions are available; expansion state survives reloads.
- FR-13a: Typing in the tree starts a speed search over item titles (and kind names); matches are highlighted and
  collapsed ancestors are expanded to reveal them.

### 4.3 Checking off

- FR-14: Clicking a checkbox toggles the item between done and not done (check and uncheck).
- FR-15: Checking/unchecking a group applies the same state to every checkable descendant.
- FR-16: A heading with its own checkbox (SF-4) toggles that checkbox as well as its descendants.
- FR-16a: Every item shows a checkbox. Checking a heading that has no checkbox and no checkable descendants
  adds an own checkbox to it (`## Title` → `## [x] Title`), so any heading can be tracked.
- FR-16b: **Mark Done** / **Mark Not Done** actions (toolbar, context menu, `Space` toggles) apply to the selected item.

### 4.4 Editing

- FR-17: **Add Item** — add a sibling after the selected item (or at the end of the document when nothing is selected).
- FR-18: **Add Child** — add a child under the selected item. Under a heading the user may choose to create a
  sub-heading (e.g. a Feature under an Epic) or a task-list line; under a task-list line only task-list lines are allowed.
- FR-19: **Edit** — change an item's title and kind (F2 / double-click on title in edit mode / toolbar).
- FR-20: **Delete** — remove an item together with its descendants and owned text, after confirmation.
- FR-21: **Move Up / Move Down** — reorder an item among siblings of the same structure (headings with headings,
  task-list lines with task-list lines), carrying its subtree.

### 4.5 Saving / write-back

- FR-21a: **Indent / Outdent** (task-list items only; `Tab` / `Shift+Tab`).
  - Indent makes the item the last child of its previous task-list sibling. It is only possible when that sibling
    directly precedes it (no paragraph text between them).
  - Outdent makes the item the next sibling of its task-list parent, placed after the parent's whole subtree.
    It is only possible when the parent is itself a task-list item.
  - The item's line, its descendants' lines and any text they own are re-indented together, so the saved file
    re-parses to the tree the UI shows. Leading whitespace of re-indented lines is normalised to spaces.
  - An item whose kind was inferred (no prefix) takes the kind inferred for its new position (Task ↔ Subtask).
- FR-22: All UI changes are *pending* until saved; the tool window title shows a `*` and Save is enabled.
- FR-23: **Save** (toolbar, `Ctrl+S` while the tree has focus) writes pending changes back into the spec document.
- FR-24: Write-back is minimal: only lines belonging to changed items are rewritten; all other lines are untouched (G2).
- FR-25: Write-back goes through the IDE Document API inside a single undoable command
  ("Update Spec ToDo List"), then the document is saved to disk.
- FR-26: An **Auto-save** toggle (persisted per project, default off) writes every change immediately.
- FR-27: **Revert** discards pending changes and reloads from the spec.
- FR-28: If the spec file is read-only, Save shows an error and keeps pending changes.

---

## 5. Non-Functional Requirements

- NFR-1: Parsing and serialisation are pure Kotlin with no IDE dependencies, fully unit tested.
- NFR-2: Round-trip invariant: `serialize(parse(text)) == text` for any input text.
- NFR-3: A 5 000-line spec parses in < 100 ms.
- NFR-4: No document mutation outside a write action; no blocking work on the EDT beyond parsing.
- NFR-5: The plugin depends only on `com.intellij.modules.platform` so it runs in Rider and all IntelliJ-based IDEs.
- NFR-6: UI follows IntelliJ UI guidelines and supports light/dark themes.
- NFR-7: IDE integration is covered by headless platform tests: the tool window panel can be constructed, and
  service load / edit / save / undo work against a real Document (AC-5, AC-6).

---

## 6. Architecture

```
model/      SpecDocument, SpecNode (TextLine | SpecItem), ItemKind, ItemStyle   (pure Kotlin)
parser/     SpecParser      text  -> SpecDocument                                (pure Kotlin)
            SpecSerializer  SpecDocument -> text                                 (pure Kotlin)
            SpecEditor      mutation ops: toggle, add, rename, retype, delete, move (pure Kotlin)
service/    SpecToDoService (project service): active file, current model, dirty flag,
                            document listener, load / save / revert, listeners
            SpecToDoSettings (PersistentStateComponent): spec path, auto-save, filter, view mode
ui/         SpecToDoToolWindowFactory, SpecToDoPanel (CheckboxTree + toolbar + progress header),
            ItemEditDialog, tree node / renderer classes
actions/    OpenSpecAsToDoAction (editor + project view popup)
```

Data flow: Document text → `SpecParser` → `SpecDocument` (tree whose pre-order traversal is exactly the
original lines) → UI. UI edits call `SpecEditor` which mutates the tree and marks touched items *modified*.
Save → `SpecSerializer` regenerates only modified lines, keeps original text for everything else → Document.

---

## 7. Acceptance Criteria

- AC-1: Opening the example in §3.4 shows Epic "Checkout" ▸ Feature "Payment" ▸ Task "Integrate gateway"
  ▸ 2 subtasks, Bug "Double charge on retry", and Feature "Receipts" (own checkbox, unchecked). Progress: 2 of 6 done.
- AC-2: Checking "Production keys" and saving changes exactly one character in the file.
- AC-3: Unchecking "Integrate gateway" and saving changes it and its two subtasks to `[ ]`.
- AC-4: Renaming, deleting, adding, and moving items then saving yields a file that re-parses to the same tree as the UI.
- AC-5: Saving can be undone with a single `Ctrl+Z` in the editor.
- AC-6: Typing in the spec editor updates the tool window (no pending changes).
- AC-7: The plugin builds with `./gradlew buildPlugin` and all tests pass with `./gradlew test`.

---

## 8. Implementation Plan

### Epic: Project Setup

- [x] Task: Gradle project with IntelliJ Platform Gradle Plugin 2.x targeting Rider (NFR-5, AC-7)
- [x] Task: plugin.xml with tool window, services, actions
- [x] Task: README with build / run / install instructions

### Epic: Spec Engine

#### Feature: Model & Parser

- [x] Task: Model types — SpecDocument, SpecItem, TextLine, ItemKind, ItemStyle (NFR-1)
- [x] Task: Parse headings with levels, kind prefixes and optional checkbox (SF-1..SF-4)
- [x] Task: Parse task-list lines with indentation nesting and kind prefixes (SF-5..SF-9)
- [x] Task: Opaque text ownership and fenced code blocks (SF-10, SF-11)
- [x] Task: Preserve line endings and trailing newline (SF-12)

#### Feature: Serializer & Editor

- [x] Task: Serializer regenerating only modified lines (FR-24, NFR-2)
- [x] Task: Toggle with descendant propagation (FR-14..FR-16)
- [x] Task: Rename and change kind (FR-19)
- [x] Task: Add sibling / add child (heading or task-list) (FR-17, FR-18)
- [x] Task: Delete with subtree (FR-20)
- [x] Task: Move up / down among same-structure siblings (FR-21)

#### Feature: Tests

- [x] Task: Round-trip tests incl. CRLF, code fences, odd whitespace (NFR-2)
- [x] Task: Parser hierarchy and kind tests (AC-1)
- [x] Task: Editor operation tests (AC-2, AC-3, AC-4)
- [x] Task: Performance test for 5 000 lines (NFR-3)

### Epic: IDE Integration

#### Feature: Service & Persistence

- [x] Task: SpecToDoSettings persistent state (FR-3, FR-26)
- [x] Task: SpecToDoService load / save / revert via Document API with undoable command (FR-22..FR-28)
- [x] Task: Document listener for external changes and conflict banner (FR-4, FR-5)

#### Feature: Tool Window UI

- [x] Task: CheckboxTree with kind icons, strike-through done items, counters (FR-6, FR-8, FR-9)
- [x] Task: Group-by-Kind view mode (FR-7)
- [x] Task: Filter All / Open / Done (FR-10)
- [x] Task: Progress header (FR-11)
- [x] Task: Navigate to source (FR-12)
- [x] Task: Expand / collapse and expansion persistence (FR-13)
- [x] Task: Toolbar — open, reload, save, revert, auto-save, add, add child, edit, delete, move (FR-17..FR-27)
- [x] Task: Checkbox on every item; checking a plain heading adds its own checkbox (FR-16a)
- [x] Task: Mark Done / Mark Not Done actions in toolbar and context menu (FR-16b)
- [x] Task: Item edit dialog (title, kind, heading vs task-list) (FR-18, FR-19)

#### Feature: Actions

- [x] Task: "Open as ToDo List" in editor and project view popups (FR-1, FR-2)

### Epic: v1.1

#### Feature: Quality

- [x] Task: Platform test that constructs the tool window panel (regression for the empty-sidebar crash) (NFR-7)
- [x] Task: Platform tests for service save, single-step undo and live reload (AC-5, AC-6, NFR-7)
- [x] Task: Verify `./gradlew buildPlugin` produces an installable plugin zip (AC-7)

#### Feature: Editing

- [x] Task: Indent / outdent task-list items in the editor engine, with tests (FR-21a)
- [x] Task: Indent / Outdent actions in toolbar and context menu with Tab / Shift+Tab (FR-21a)

#### Feature: Navigation

- [x] Task: Speed search in the tree (FR-13a)

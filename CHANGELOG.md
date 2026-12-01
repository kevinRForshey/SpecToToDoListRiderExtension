# Changelog

All notable changes to Spec To ToDo List are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/). The section for the version being built becomes the plugin's
change notes on JetBrains Marketplace.

## [Unreleased]

### Security

- A spec with a very long run of spaces inside a heading could freeze the IDE while it was parsed. Parsing is now
  linear in the line length.
- Item titles and file names are escaped before they're shown in dialogs, so a spec from an untrusted repository
  can't inject HTML into them.
- Release builds: GitHub Actions are pinned to commit SHAs, the build job's token is read-only, release tags must be
  on `main`, signing runs without a Gradle cache, and the Gradle distribution is checked against its SHA-256.

### Changed

- The spec's document is no longer looked up on every keystroke in any editor, only checked by identity.

## [0.1.0] - 2026-12-01

First public release.

### Added

- **Spec ToDo** tool window that turns a Markdown spec into an interactive ToDo list.
- Headings (`## Epic: Billing`) become groups and GFM task-list lines (`- [ ] Task: …`) become checkable items.
  Epic, Feature, Story, Task, Subtask, Bug, Chore and Milestone kinds are recognised from prefixes.
- Check and uncheck items with the checkbox, `Space`, or **Mark Done** / **Mark Not Done**.
  Checking a group checks everything in it, and any heading can be checked.
- Hierarchy view or **Group by Kind**, an All / Open / Done filter, and an overall progress bar.
- Add, add child, rename, change kind, delete, move up / down, and indent / outdent (`Tab` / `Shift+Tab`) items.
- Speed search: start typing in the list to jump to an item.
- **Save** writes changes back into the spec with minimal edits, as a single undoable step. Text the plugin does
  not understand is kept byte-for-byte. Optional auto-save.
- The list follows edits made directly in the spec, and warns when the spec changes while there are unsaved changes.
- Open a spec from **Tools → Open Spec as ToDo List…**, or by right-clicking a `.md` file in the editor,
  Project view or Solution Explorer.
- Works in JetBrains Rider and every other IntelliJ-based IDE, 2026.3 or newer.

[Unreleased]: https://github.com/kevinRForshey/SpecToToDoListRiderExtension/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/kevinRForshey/SpecToToDoListRiderExtension/commits/v0.1.0

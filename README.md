# Spec To ToDo List

A [Kode With Kevin](https://github.com/kevinRForshey) (KWK) plugin for JetBrains Rider and other IntelliJ-based IDEs (2026.3 or newer).

This is an extension that takes a product/feature spec that could be used in Spec Driven Development and then turns it into  a ToDo List that can be viewed and edited in Rider.

## What it does

Open a Markdown spec in the **Spec ToDo** tool window (right sidebar, or right-click a `.md` file → **Open as ToDo List**):

- Headings become groups: `## Epic: Billing`, `### Feature: Invoices` (a heading can carry its own checkbox: `#### [ ] Task: …`).
- GFM task-list lines become checkable items: `- [ ] Task: …`, `- [x] Bug: …`, nested by indentation.
- View as a hierarchy or **grouped by kind** (Epics, Features, Stories, Tasks, Bugs, …), filter by All / Open / Done, see overall progress.
- Check and uncheck items, add, add a child, edit the title or kind, delete, and move items up or down.
- **Save** (Ctrl+S in the tree) writes the changes back into the spec with minimal, undoable edits. Everything else in the file is kept exactly as it was. You can also turn on **Auto-save**.

The full specification lives in [SPEC.md](SPEC.md). This project is built spec-first, and the implementation plan in that file is itself a ToDo list the plugin can open.

## Build & run

Requires JetBrains Rider 2026.3+ (the plugin targets JVM 25). No system JDK is needed; Rider's bundled JBR works:

```bash
export JAVA_HOME=~/.local/share/JetBrains/Toolbox/apps/rider/jbr   # adjust to your Rider install
./gradlew test          # engine unit tests
./gradlew testIdea      # IDE tests (tool window, save, undo, live reload) on IntelliJ IDEA; first run downloads it
./gradlew check         # both
./gradlew buildPlugin   # -> build/distributions/SpecToToDoList-<version>.zip
./gradlew runIde        # launches a sandbox Rider with the plugin
```

`riderLocalPath` in `gradle.properties` points the build at a local Rider install. If that path does not exist, Rider `riderVersion` is downloaded instead.

Install the built zip with **Settings → Plugins → ⚙ → Install Plugin from Disk…**.

## Layout

| Path | Purpose |
|------|---------|
| `model/` | `SpecDocument`, `SpecItem`, `TextLine`, `ItemKind` (pure Kotlin) |
| `parser/` | `SpecParser`, `SpecSerializer`, `SpecEditor` (pure Kotlin, lossless round-trip) |
| `service/` | Project service (load, save, revert, external-change detection) and persisted settings |
| `ui/` | Tool window, checkbox tree, renderer, item dialog |
| `actions/` | "Open as ToDo List" action |

## Verifying compatibility

```bash
./gradlew verifyPlugin  # JetBrains Plugin Verifier against Rider and IntelliJ IDEA 2026.3
```

## License

Copyright 2026 Kode With Kevin (KWK). Licensed under the [Apache License, Version 2.0](LICENSE); see also [NOTICE](NOTICE).

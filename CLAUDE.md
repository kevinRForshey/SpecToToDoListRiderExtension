# SpecToToDoList (Rider / IntelliJ plugin)

Kotlin + Gradle (IntelliJ Platform Gradle Plugin). Not .NET: the global .NET build/test rules don't apply here.
The spec is `SPEC.md`; its implementation plan is a checklist that should stay in sync with the code.

## Gradle commands (keep output small)
Always pass `-q --console=plain`. Gradle's default rich console and lifecycle logging flood context.

- Unit tests (engine): `./gradlew -q --console=plain test`
- One test class: `./gradlew -q --console=plain test --tests '<fully.qualified.Class>'`
- IDE tests on IntelliJ IDEA: `./gradlew -q --console=plain testIdea` (slow, first run downloads IDEA)
- Both (what CI runs): `./gradlew -q --console=plain check`
- Package: `./gradlew -q --console=plain buildPlugin` (output in `build/distributions/`)
- Plugin Verifier: `./gradlew -q --console=plain verifyPlugin`. This is slow, so run it only when asked or before a release.

Run `--tests`-filtered tests for what you touched before running `check`.
When a test fails, `-q` only says "There were failing tests". Read the failure from
`build/test-results/<task>/TEST-*.xml` (grep for `<failure`) instead of rerunning without `-q`.
For long runs, use context-mode `ctx_execute` and print only the failures and summary.

## VS Code extension (`vscode/`)
TypeScript port. Its spec deltas and plan are in `vscode/SPEC.md`. Run these from `vscode/` with `-s` to keep npm quiet:

- Type check: `npm run -s lint`
- Engine + fixture tests (vitest): `npm test -s`; one file: `npx vitest run test/engine/<file>.test.ts`
- Integration tests in VS Code: `npm run -s test:integration`. The first run downloads VS Code, and it opens a window,
  so only run it after changing `src/*.ts` (not the engine). On Windows the mocha output gets lost, so trust the exit code.
- Package: `npm run -s package` (outputs `vscode/spec-todo-list-<version>.vsix`)

`src/engine/` mirrors the Kotlin engine file for file. Any change to parsing or editing must go into both engines,
and you should add a case to `spec-fixtures/` (both test suites run it; see its README).

## Don't
- Don't run `runIde` or `screenshots` unless asked. They open GUI windows.
- Don't run `signPlugin` or `publishPlugin`. They need signing secrets and publish to Marketplace.
- Don't commit `*.pem`, `*.key`, `*.crt` or `.signing/`.
- Don't run `vsce publish` or `ovsx publish`.

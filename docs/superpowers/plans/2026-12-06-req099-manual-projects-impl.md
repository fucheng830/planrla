---
REQ-ID: REQ-099
---

# REQ-099 Manual Projects Implementation Plan

> **For agentic workers:** Implement inline in the current REQ-099 worktree. Work task-by-task with tests before implementation; do not dispatch subagents.

**Goal:** Only explicitly registered, active projects receive disk-synchronized sessions, and archive all non-whitelisted legacy projects through a safe one-time script.

**Architecture:** Add a read-only active-project path lookup that preserves Windows path canonicalization, then make `sessionsDb.createSession` return `null` without writes for missing or archived projects. Preserve app-created/derived session registration and kanban worktree attribution. Add a standalone database archive CLI with an explicit dry-run/apply gate and online backup.

**Tech Stack:** Node.js ESM, TypeScript, better-sqlite3, Node test runner, SQLite.

---

## Files and responsibilities

- `server/modules/database/repositories/projects.db.ts`: canonical read-only lookup for active project paths.
- `server/modules/database/repositories/sessions.db.ts`: gate provider-disk session upserts on that lookup; do not change `createAppSession` or `deriveSession` registration.
- `server/modules/providers/list/*/*-session-synchronizer.provider.ts`: treat a `null` upsert as skipped; do not index skipped sessions or count them as persisted.
- `server/modules/database/tests/sessions.db.integration.test.ts`, `sessions-provider-mapping.test.ts`, `projects.db.integration.test.ts`, `server/modules/search/tests/session-search-indexer.test.ts`, `session-search-phase.test.ts`, and provider sync tests: register fixture workspaces explicitly and lock skip behavior.
- `server/scripts/archive-auto-projects.js`: explicit, dry-run-first archive CLI with project ID/path whitelist and SQLite online backup.
- `server/scripts/archive-auto-projects.test.js`: isolated SQLite coverage of argument validation, path/id whitelist, dry-run, backup-before-write, and idempotence.
- `package.json`: include server maintenance-script tests in `npm run test:scripts`.
- `README.md`, `README.zh-CN.md`: describe automatic session discovery as scoped to manually added projects.
- `docs/retros/2026-12-06-req099-manual-projects.md`: capture implementation decisions and verification evidence.
- `docs/superpowers/specs/2026-12-06-req099-manual-projects-design.md`: approved design.

## Task 1: Test active-project lookup and session skip semantics

**Files:**
- Modify: `server/modules/database/tests/projects.db.integration.test.ts`
- Modify: `server/modules/database/tests/sessions.db.integration.test.ts`

- [x] Add a project lookup test using a Windows-style `C:\workspace\Manual` path: active lookup with different casing resolves the stored canonical path; after `updateProjectIsArchivedById`, active lookup returns `null`.
- [x] Add one session test that calls `createSession` for an unregistered cwd and asserts return value `null`, no session row, and no project row. In the same test, archive a registered project and assert a disk sync for it also returns `null` without changing its archive state.
- [x] Seed active project rows in existing session repository tests before `createSession`; keep the timestamp test on `createAppSession` unchanged and retain the kanban test with the project root registered.
- [x] Run the two tests and confirm the new lookup/skip assertions fail before implementation.

Run:
```sh
npx cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test --test-force-exit server/modules/database/tests/projects.db.integration.test.ts server/modules/database/tests/sessions.db.integration.test.ts
```
Expected before implementation: new active lookup test fails because the method does not exist; session test exposes implicit project/session creation.

## Task 2: Gate provider sync without breaking explicit app sessions

**Files:**
- Modify: `server/modules/database/repositories/projects.db.ts`
- Modify: `server/modules/database/repositories/sessions.db.ts`
- Modify: the seven provider synchronizers under `server/modules/providers/list/{claude,codex,cursor,gemini,kimi,opencode,zcode}/`.
- Modify: affected DB/search/provider sync fixtures named above.

- [x] Add `projectsDb.getActiveProjectPath(projectPath)` as a read-only lookup. Normalize the input; match drive-letter Windows paths case-insensitively and return the existing stored row/path only when `isArchived = 0`; use exact normalized matching for other paths.
- [x] Change only disk-oriented `sessionsDb.createSession` to resolve an active project first. Return `null` before any session lookup/write if absent; otherwise use the project's canonical `project_path` for existing upsert behavior. Leave `createAppSession` and `deriveSession` untouched.
- [x] Make `findLatestPendingAppSession` return `null` unless the normalized path resolves to an active project, and query by the canonical stored path. This prevents OpenCode/Kimi/ZCode watcher pre-binding from mutating an app row for an archived or unregistered workspace.
- [x] In each provider full-sync loop, increment its persisted-session count only after `createSession` returns a session id. Claude/Codex incremental sync must return `null` and skip `ensureSessionIndexed` when the upsert returns `null`; the other incremental methods already forward the nullable id.
- [x] Update fixtures that intentionally test persisted sessions to explicitly register the relevant project path first. For search fixtures using `C:/proj`, seed that project in the isolated database helper. Register the Kimi/OpenCode test workspace before full-sync tests; app-session fixtures continue using their existing app creation path.
- [x] Run the focused DB, search, Kimi and OpenCode synchronizer tests. Confirm active-project sessions and kanban root attribution remain intact, while missing/archived projects produce no session row.

Run:
```sh
npx cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test --test-force-exit server/modules/database/tests/projects.db.integration.test.ts server/modules/database/tests/sessions.db.integration.test.ts server/modules/database/tests/sessions-provider-mapping.test.ts server/modules/search/tests/session-search-indexer.test.ts server/modules/search/tests/session-search-phase.test.ts server/modules/providers/tests/kimi-sessions.test.ts server/modules/providers/tests/opencode-sessions.test.ts
```
Expected: all listed test files pass.

## Task 3: Add the one-time archive CLI

**Files:**
- Create: `server/scripts/archive-auto-projects.js`
- Create: `server/scripts/archive-auto-projects.test.js`

- [x] Implement exported `parseArgs(argv)` supporting `--db <path>`, required `--all-auto`, repeatable `--keep <projectId-or-projectPath>`, optional `--apply`, and `--help`. Reject unknown flags, missing values, missing `--db`, and missing `--all-auto`; no implicit default DB path.
- [x] Implement `runArchive({ dbPath, keepValues, apply })`. Open only an existing SQLite file (`fileMustExist`); resolve each whitelist value by exact project ID first, otherwise by normalized project path (Windows drive/UNC case-insensitive, POSIX case-sensitive). Reject unknown values before backup or writes.
- [x] In dry-run mode, list currently active non-whitelisted project IDs/paths and make no backup or DB mutation. In apply mode, when there are targets, create a uniquely named adjacent backup with `db.backup(backupPath)` and await completion before a transaction sets only those active project rows to `isArchived = 1`. Do not delete project/session rows or files. Return/report the backup path and archived count. When no rows need archiving, report zero and do not create an unnecessary backup.
- [x] Test dry-run leaves the DB unchanged; both projectId and project_path preserve the row; unknown keep values fail before a backup; apply creates a readable pre-change backup, archives only non-whitelisted active rows, and a repeated apply archives zero additional rows.
- [x] Run the dedicated Node test file and inspect the CLI help/dry-run output against a temporary database only.

Run:
```sh
node --test server/scripts/archive-auto-projects.test.js
```
Expected: all archive CLI tests pass; no production database is opened or modified.

## Task 4: Update user-facing discovery wording and run regressions

**Files:**
- Modify: `README.md`
- Modify: `README.zh-CN.md`

- [x] Replace statements that imply every session under `~/.claude` is surfaced regardless of project registration with wording that sessions are automatically discovered only for projects the user added. Preserve the provider/session-discovery feature claim within that scope.
- [x] Search `src/` for project-auto-discovery prompts. The existing “自动发现” UI copy is A2A LAN node discovery and is unrelated; leave it unchanged.
- [x] Run the requested regression set: `projects-main-agent.test.ts`, `project-agents.test.ts`, `projects.db.integration.test.ts`, `req065b-migrations.test.ts`, and `project-tombstone.test.ts`.
- [x] Run the full server test suite to find any remaining session fixtures that relied on implicit project creation, and explicitly register only those test workspaces that represent valid manual projects.

Run:
```sh
npx cross-env TSX_TSCONFIG_PATH=server/tsconfig.json node --import tsx --test --test-force-exit server/modules/database/tests/projects-main-agent.test.ts server/modules/database/tests/project-agents.test.ts server/modules/database/tests/projects.db.integration.test.ts server/modules/database/tests/req065b-migrations.test.ts server/modules/projects/tests/project-tombstone.test.ts
npm test
```
Expected: all five requested regression files and the full suite pass.

## Task 5: Final verification and delivery

- [x] Run `npm run typecheck`, `npm run build`, `npm run test:scripts`, and `git diff --check`; report exact results without claiming any command that was not run.
- [x] Verify `git status --short --branch`, inspect the final diff for accidental DB/data files, check that the root has no `nul` file, and ensure no file exceeds 500 lines or the feature changes exceed the 300-line code budget.
- [x] Keep the work on `feat/req099-manual-projects`; do not push or merge. Report changed files, the skip-vs-tombstone decision, archive script syntax/safety behavior, and test outcomes for Archie’s handoff.

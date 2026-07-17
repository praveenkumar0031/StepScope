# Changelog

All notable changes to StepScope are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [1.1.0] — 2026-07-17

### Fixed

- **DockerRunner ignores `runs-on`** (correctness): The Docker runner previously hardcoded `ubuntu:latest` regardless of the workflow's `runs-on` field. It now resolves the image from a lookup table (`ubuntu-latest` → `ubuntu:24.04`, `ubuntu-22.04` → `ubuntu:22.04`, `ubuntu-20.04` → `ubuntu:20.04`), passes through labels that already look like Docker image references (`node:20`, `my-registry/img:tag`), and falls back to `ubuntu:24.04` with a `console.warn` for unknown labels.

- **`self-hosted` silently remapped** (correctness): `runs-on: self-hosted` now throws a clear, descriptive error instead of quietly mapping to `ubuntu:24.04`. This prevents misleadingly-passing runs for a configuration that makes no sense in the Docker runner model.

- **Blocking `execSync` in Docker setup/teardown** (reliability): All `execSync` calls in `DockerRunner` (`docker images`, `docker pull`, `docker create`, `docker start`, `docker exec mkdir/touch/cat`, `docker rm -f`) have been replaced with non-blocking `spawn` calls using argument arrays. `docker pull` now streams per-line progress to the dashboard as `image_pulling_progress` lifecycle events, so the UI no longer appears frozen during cold-image pulls.

- **Shell injection via `docker exec`** (security): The runner previously built a shell-interpolated string and invoked `spawn(cmd, { shell: true })`, only escaping double-quotes in `step.run` and env values. Backticks, `$()`, semicolons, and other metacharacters could execute unintended commands inside the container. The fix switches to `spawn('docker', [...argArray], { shell: false })` for all invocations, passing `step.run` as a verbatim argument to `sh -c` with no outer shell layer. Env vars are passed as individual `-e KEY=value` array elements.

- **Secret masking misses cross-chunk splits** (security): `EventBus.emitStepLog` previously masked secrets per data-event chunk. A secret value split across two consecutive chunks (e.g. `chunk1="mysec"`, `chunk2="ret"` for secret `"mysecret"`) would escape unmasked. The fix adds a per-`(jobId, stepId)` line-buffer: only complete lines (terminated by `\n`) are emitted; incomplete trailing fragments are held back until the next chunk. A bounded flush fires after 200 ms or 4 KB to keep `\r`-based progress tools (npm spinners, test runners) responsive, and `emitStepFinished` drains any remaining buffer before marking the step done.

- **`GITHUB_OUTPUT` heredoc format not parsed** (correctness): Both `DockerRunner` and `LocalRunner` only handled the simple `key=value` form. GitHub Actions also supports a multiline heredoc form (`key<<DELIM / ... / DELIM`). A shared `parseGithubOutput` function now handles both forms correctly, including the case where the delimiter string appears as normal text in the value body.

- **No cleanup guarantee when `setupJob` throws** (reliability): The scheduler's `try/finally` block previously called `teardownJob` unconditionally, including when `setupJob` itself had thrown before any container was created — causing a second error during teardown of a non-existent container. The fix tracks a `setupCompleted` flag and only calls `teardownJob` when setup successfully completed.

### Added

- `resolveImage(runsOn, jobId)` — exported from `dockerRunner.ts` for testability; handles the full image resolution chain (config override → known label map → Docker-image pass-through → fallback).
- `parseGithubOutput(content)` — new shared module at `core/parser/parseGithubOutput.ts` supporting both `key=value` and `key<<DELIM` heredoc output forms.
- `"image_pulling_progress"` lifecycle event status — emitted during `docker pull` with per-line progress details; the dashboard captures it in the event log panel.
- `stepscope.config.json` support — place at project root with an `imageMap` object to override the Docker image used for any specific job by ID.
- New test files: `tests/parseGithubOutput.test.ts`, `tests/eventBus.test.ts`.
- Expanded tests in `tests/dockerRunner.test.ts` (Issues 1–3) and `tests/scheduler.test.ts` (Issue 6).

### Changed

- `RunContext` interface gains an optional `job?: Job` field — backward-compatible; `LocalRunner` ignores it.
- `package.json`: version `1.0.1` → `1.1.0`, added `engines: { "node": ">=22" }`, added 5 npm keywords, added `author` field, narrowed `files` array to exclude `dist/tests` from published tarball.
- Dashboard `dockerLifecycle` handler: added explicit `image_pulling_progress` no-op branch with a comment documenting the default-safe pattern for future status additions.

---

## [1.0.1] — Initial published release

Initial public release on npm.

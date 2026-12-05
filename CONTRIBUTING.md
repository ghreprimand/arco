# Contributing to Arco

Contributor setup, verification, code style, and repository workflow. Extension recipes are in [Extending Arco](docs/EXTENDING.md).

For documentation page structure and density, see [Documentation style](docs/STYLE.md). For the architecture map, see [Architecture](docs/ARCHITECTURE.md). For terminology, see [Glossary](docs/GLOSSARY.md). For "don't regress X," see [Gotchas](docs/GOTCHAS.md). For debugging and hot-reload notes, see [Diagnostics](docs/DIAGNOSTICS.md).

Contributions are accepted under the repository's GPL-3.0-only license.

Vulnerabilities are reported privately through the process in
[SECURITY.md](SECURITY.md#reporting-a-vulnerability); public issues and pull
requests must not disclose unresolved security vulnerabilities.

## Quick guide

1. Open a bug report or change proposal issue using the matching form. For substantial work, read this guide first and describe the problem and smallest useful change.
2. Choose whether to implement the change, ask for guidance, or report it only. Wait for maintainers to confirm the approach before starting implementation.
3. Comment "I'll work on this" on the issue before starting, so others do not duplicate the work. If work stops, say so on the issue.
4. Comment on the issue with the agreed scope, then open a pull request that links the issue. Pull requests are welcome after the approach is agreed.

Report security vulnerabilities through the private process in [SECURITY.md](SECURITY.md#reporting-a-vulnerability), never in a public issue or pull request.

---

## Setup

```bash
git clone https://github.com/ghreprimand/arco.git
cd arco
npm install
npm run dev
```

Open <http://localhost:5173>.

**Native deps under npm 12.** Prefer `npm ci --include=dev` to install the lockfile without rewriting it. `npm install` can renormalize optional peer flags without changing versions; review lockfile changes before committing. SQLite uses its bundled Node-API prebuild. The version-keyed `allowScripts` entry permits the `node-pty` terminal build; review and update it when changing that dependency. `npm install-scripts ls` shows script approvals. Approving a previously blocked script does not run it; follow approval with `npm rebuild node-pty`.

A missing SQLite binding can leave the server running while Recall is unavailable. A healthy boot logs `Recall index backfilled N workflows`; a failure logs `RECALL DISABLED` with a recovery command. The System modal's Recall-index check also reports the problem.

Requirements:

- Node.js **24 or 26**. The SQLite and terminal bindings use Node-API. If a binding cannot load, reinstall dependencies with `npm ci --include=dev` and check platform compatibility.
- One or more configured providers: Claude (`claude auth login`), Codex (`codex login`), Cursor (`cursor-agent login`), Antigravity CLI (sign in through Settings), or a local backend (Ollama, LM Studio, or `llama-server` + `~/.arco/llamacpp.json`)
- Linux, macOS or Windows (see the cross-platform notes in [`docs/GOTCHAS.md`](docs/GOTCHAS.md))

`npm run dev` starts both the server (port 3001, `tsx watch`) and the client (port 5173, Vite) under `concurrently --kill-others`. If one dies, both die.

---

## Repo structure

```text
Arco/
├── shared/src/protocol/             # shared WS message types split by domain
│   │                                #   between client and server. `shared/src/protocol.ts`
│   │                                #   is a thin barrel re-exporting `./protocol/index.js`.
├── server/src/
│   ├── index.ts                     # boot, WS dispatcher switch, workflow lifecycle
│   ├── ws/                          # per-domain WS handlers: turnEngine (primary-turn dispatch,
│   │                                #   post-settle armed actions), updatePrimaryConfig,
│   │                                #   cluster/handoff/compact/gate/posture/bakeoff handlers
│   ├── http/                        # router.ts + per-domain *Routes.ts
│   ├── chatMode.ts                  # Chat-tab contract (provider sets, web toggle, saved-chat list)
│   ├── goalRun.ts                   # goal-run arming + deterministic stop decision
│   ├── taskDispatcher.ts            # operator-armed cluster task dispatcher
│   ├── primitives/                  # seedWorker, runReviewer, exportContext, reviewContent,
│   │                                #   runCompare, runResearch, runDocEdit, runMdTuneup
│   ├── providers/                   # claude, claude-native/, codex, codex-appserver/,
│   │                                #   ollama, ollamaTools, llamacpp,
│   │                                #   llamacppManager, llamacppRecovery, lmstudio, strata, deepseek,
│   │                                #   cursor/ (acp worker + print.ts one-shot), antigravity/;
│   │                                #   shared: codexCodeMode, goalBlock, outputStyle
│   ├── mcp/                         # MCP registry + clusterMcpServer/clusterMcpTools +
│   │                                #   clusterMcpLoopback (Cursor) + osvCheck + safeEnv
│   ├── projectTrust.ts              # untrusted-repository skills/settings gate
│   ├── skillAudit.ts                # user-triggered skill security audit
│   ├── skillUsage.ts                # skill-usage telemetry sidecar
│   ├── primitiveDrift.ts            # Review/Handoff/Spawn model vs live catalog
│   ├── configValue.ts              # !cmd / ${ENV} config interpolation
│   ├── prompts.ts                   # parameterized /prompt template expansion
│   ├── memoryMonitor.ts             # RSS/heap trend logging (gated)
│   ├── clusterEfficiency.ts         # per-cluster efficiency-level bundle
│   ├── ultracodeFleetWatcher.ts     # ultracode background-subagent fleet telemetry
│   ├── recentFilesLedger.ts         # agent-writes ledger (ARTIFACTS RECENTS)
│   ├── workers/                     # WorkerManager, RSS guard, /proc activity probe
│   ├── workflowStore.ts             # events.jsonl persistence
│   ├── workflowMeta.ts              # meta.json
│   ├── planStore.ts                 # plan briefs
│   ├── crashRecovery.ts             # boot-time recovery
│   ├── sessionJsonl.ts              # Claude JSONL watcher
│   ├── contextEstimator.ts          # byte-count fill
│   ├── contextCalibrator.ts         # ground-truth calibration
│   ├── auth.ts                      # per-provider login triggers
│   ├── catalog.ts                   # provider model catalog and live model discovery
│   ├── claudeMdDiscovery.ts         # CLAUDE.md walker (cwd -> root + ~/.claude)
│   ├── codexUsage.ts                # Codex 5h/weekly usage probe
│   ├── codexRolloutTokens.ts        # per-call token usage snapshot
│   ├── handoffPrompts.ts            # user-editable Handoff prompts
│   ├── skills.ts                    # .arco/skills/ scanner + manifest builder
│   ├── git.ts                       # GitDialog backing (status + checkout)
│   ├── settings.ts                  # operator settings (cascade: defaults → global → project)
│   ├── usage.ts                     # Claude 5h/weekly usage probe
│   ├── github.ts                    # gh proxy
│   ├── toolbox.ts                   # tool catalog
│   ├── capabilities.ts              # CLI version detection
│   ├── quota.ts                     # per-provider throttle state
│   ├── previewProxy.ts              # per-workflow dev-server iframe proxy
│   ├── previewAutoDetect.ts         # Bash-sniff + /proc-fd auto-detection
│   └── (workers/pidRegistry.ts)     # worker pid tracking + orphan reaping
├── client/src/
│   ├── main.tsx                     # entry; theme bootstrap and the terminal pop-out query
│   ├── App.tsx                      # top-level layout
│   ├── components/                  # all UI components
│   ├── stores/appStore.ts           # Zustand store (~2000 lines; types in appStore.types.ts)
│   ├── ws/handleServerMessage.ts    # server-to-client message switch
│   ├── hooks/
│   │   ├── useWebSocket.ts          # WS connection + reconnect + rehydrate
│   │   └── useTabSingleton.ts       # duplicate-tab gate
│   ├── themes/                      # role-based CSS vars + shaders
│   └── utils/                       # format (efforts, ctx windows), modelCatalog, chatText, linkify, and related utilities
├── scripts/arco                   # launcher (start/stop/restart/status/logs)
├── docs/                            # this doc set
├── DEVLOG.md                        # chronological development log
├── README.md                        # user-facing introduction
└── CONTRIBUTING.md                  # this file
```

---

## Headless smoke harness

`scripts/smoke/` contains WebSocket scenarios for protocol and workflow behavior.
The harness in `scripts/smoke/lib.ts` provides `connect()`, `send()`,
`waitFor(predicate, timeoutMs)`, and `close()` helpers. Scenarios create a
workflow, exercise a protocol surface, assert broadcasts, and clean up.

List the available commands with:

```bash
npm run | grep smoke:
```

Run a smoke only against an isolated server with a temporary `ARCO_HOME` and a
synthetic project. Do not point it at an installed or shared Arco service. Smoke
startup and cleanup can interact with persisted workflows and worker state.

```bash
ARCO_HOME=<temporary-arco-home> ARCO_PORT=3099 npm run dev:server
ARCO_HOME=<temporary-arco-home> ARCO_PORT=3099 ARCO_SMOKE_WS_URL=ws://localhost:3099/ws npm run smoke:<name>
```

Use a separate temporary home and port for each concurrent server. Some
scenarios require environment variables. `requireServerEnv()` in `lib.ts` makes
a scenario stop immediately with a clear message when a prerequisite is absent.
`ARCO_TEST=1` enables test-only debug hooks; do not set it in a shared service
environment.

Assertions should use real exported constants rather than copied values. A
smoke should derive fixture size from the relevant limit so later limit changes
do not silently invalidate the assertion. A feature that adds protocol messages,
broadcasts, or persisted store fields should include a descriptive scenario
under `scripts/smoke/` and a matching `smoke:<feature>` script in `package.json`.
Keep fixtures synthetic and isolate provider calls.

The Windows package smoke uses a temporary launcher and loopback listener in
place of a registered scheduled task. On a service-stop failure, its
`Windows service smoke:` line gives the probe steps, exit codes, known
failure markers and fixture liveness. It omits command lines, paths and
environment values.

Metadata writes also open the process-wide Recall index. The existing
`trackRecallFixture()` helper in
`server/src/testSupport/recallFixture.test-support.ts` tracks its projections
and closes its connection at fixture teardown. Fixtures install it before the
first metadata write and call its returned closure after `settleProjectWrites()`
and before removing the whole temporary Arco home. Settling writes alone leaves
the Recall database open. Project-only cleanup keeps the shared index available. Remote-action tests observe the handler's
terminal broadcast because action acknowledgment means dispatch, not completion.

---

## Type checks + builds

Hosted CI runs the build, typecheck, unit suite, privacy audit, and configured smoke checks. Run the per-change checks before landing changes.

Hosted CI (the **CI** workflow) runs on three occasions. A push to `main` runs the verify job on Ubuntu, macOS and Windows, the Ubuntu and Windows browser smokes and the Docker smoke; pushes that touch only `docs/**`, `devlog/**` or root-level `*.md` files skip it. The verify job on a push to `main` also audits the full history of every branch and tag (`node scripts/public-audit.mjs --history`); other runs audit the checked-out commit's history and the tags (`--history-head`). A weekly run adds the best-effort macOS browser job. The CI `workflow_dispatch` form checks a selected ref, with an `os` input of `ubuntu`, `macos`, `windows` or `all`. Pull requests do not start CI. Release calls the same checks on the final tag with `os` set to `all`. Every run also builds and smoke-tests the native packages. The suites that need the Linux isolated-server harness report as skipped on Windows. Every job has a timeout, and a newer run on the same ref cancels the older one. Hosted minutes are metered, and macOS and Windows runners bill at a multiple of Linux. Per-change checks include focused tests, build, typecheck, the public tree audit and the help registry check.

CI and Release use `.github/actions/setup-arco/action.yml` for Node, development dependencies and the existing optional ripgrep prerequisite. Release disables npm caching and calls CI to check all three systems, audit the full repository history and build the six native packages once. Both the package install smokes and release assembly use those native artifacts. GitHub Release creation and npm staging run only after the required checks pass and the package audit succeeds. A dropped hosted job still requires a targeted manual rerun.


```bash
# Type check across all three workspaces (no emit):
npm run typecheck

# Full build (production; cleans dist/ first):
npm run build
```

Anything failing `tsc` fails the workspace's `build`. The `ClientMessage` / `ServerMessage` discriminated unions (in `shared/src/protocol/clientMessages.ts` / `serverMessages.ts`, re-exported via the `shared/src/protocol.ts` barrel) are exhaustively switched on the client and the server. Adding a new variant without updating both sides will cause a compile error.

### Unit tests

Hosted CI runs two Windows unit jobs per Node version. The unit runner
discovers the same files in each job and assigns each file to one job,
starting with the files that took longest in CI. It uses
`scripts/unit-test-windows-times.json` for weights of 2 seconds and above.
The initial weights are median durations in milliseconds from four Windows
runs before the test cuts. New and shorter files use a 750 ms weight, so a
new test needs no table change. Refresh the weights from measured Windows
durations if the two jobs drift apart. Each job logs its own file count and
the total discovered by the runner. Both completed counts must add up to
that total. Linux, macOS and unsharded runs use the entire discovered suite.

`npm run test:unit` supplies a temporary `HOME` and a separate temporary
`ARCO_HOME`. It also checks its dedicated temporary directory for new `arco-*` folders after the tests, even on failure. Leftovers are listed in a warning and removed with the sandbox; they do not change the test result. `node scripts/smoke/run-browser-suites.mjs` applies the same check in a fresh temporary directory. Single-file tests must do the same before importing runtime
modules. `installIsolatedTestHome(root)` in `server/src/testSupport/isolatedHome.ts`
sets both for fixtures. Tests refuse the default home, paths inside it and
symlink aliases, even when `ARCO_HOME` explicitly names them. Node's test-runner
context, test entry filenames and a loaded `node:test` detect test execution;
`NODE_ENV` alone does not. Atomic writers also check cached paths when writing,
so importing a store before the fixture setup cannot bypass that check.

Compare existing file and folder paths through `realpath` on both sides. macOS
can expose temporary fixtures through `/var` while Arco stores paths under
`/private/var`. To check that an output is already resolved, compare the output
directly with the resolved expected path.

The updater fixtures copy one prepared release history into independent repositories;
its CRLF case creates a fresh clone so Git initializes the index with line-ending
conversion enabled. Public-audit fixtures write their initial local configuration
directly; cases that exercise configuration changes still use Git. Listing parity
captures each implementation once, while project race cases keep concurrent
renames, listings and creations without repeating a load benchmark. Artifact and
cluster-output checks retain their boundary-sized fixtures and print setup and
request durations separately. These diagnostics distinguish fixture overhead from
the time spent in the product without changing pass criteria. The input-delivery
fixture logs cleanup stages and, if its process stays open, the active resource
types. A per-file timeout capture can use those lines to distinguish stalled
cleanup from a process that stays open after cleanup. On Windows, the unit
runner uses Node's `--test-force-exit` for the input-delivery and research-rounds
files, which have stalled after their tests and hooks completed. Node still
reports failed assertions and hooks, and the per-file wall-clock limit still
applies to unfinished work. The Smart pickup pause/resume check reports the
pending phase and evaluator and wake counts when interrupted. The late-result
race has a separate case in the same fixture.

Pure-logic modules ship a co-located `*.test.ts` run under the Node built-in runner: `node --conditions development --import tsx --test <file>`. Each is wired as a `test:<name>` script (root `package.json` + `server/package.json`), e.g. `npm run test:cursor-models`. Convention: add a co-located test for each new deterministic parser, budgeter, or matcher. Run the relevant `test:*` script and `npm run typecheck`; run the aggregate unit suite with `npm run test:unit`.

---

## Doc-sync (`npm run docs:check`)

The in-app help system has three pieces that must stay in lockstep: `data-help="key"` attributes on client elements, the `HELP_CONTENT` registry (`client/src/help/content/`), and the manual sections (`client/src/help/manualSections/`). Nothing at compile time enforces that a `data-help` key has a matching entry, or that an entry's `manualSection` link resolves to a real section id. `scripts/docs-check.ts` does:

```bash
npm run docs:check              # report + fail on a real orphan / dangling link
npm run docs:check -- --self-test   # fixture self-test (proves it fails loudly)
```

What it enforces (hard-fails the build):

- **Every `data-help` key has a `HELP_CONTENT` entry.** A clicked element with no help text is dangerous: it is a hard error.
- **Every `manualSection` link resolves to a real section id.** Dangling "Read more in manual" link -> hard error.

What it reports without failing:

- **Unreferenced entries** (an entry no element points at) -> **warning**, not error. Wire the entry or remove it when convenient.
- **Coverage percentage**: the share of interactive elements carrying `data-help`. This measure is informational only in `docs:check`.

No browser suite walks every view for missing `data-help` keys. `npm run smoke:browser -- help-docs` opens the real manual and contextual help against a fixture. When adding or rearranging controls, check the new control in help mode by hand.

Dynamic keys (`data-help={`rightpanel.tab.${id}`}`) and forwarded-prop helpers (`help="..."`, forwarded `help` defaults, `helpKey="..."`, `const helpKey = ... ? 'a' : 'b'`, `{ 'data-help': key }`) are recognized so they don't produce false errors. See the header comment in `scripts/docs-check.ts` for the exact heuristics, and `docs/CLIENT.md` under `Help system`.

**Feature documentation obligation:** every feature change ships its own `data-help` attributes + `HELP_CONTENT` entries + manual section(s) when it adds controls, and **`npm run docs:check` must stay green** (no new hard errors). Run it alongside `npm run typecheck` and the unit suite before landing a documentation change; check new controls in help mode when controls change.

---

## Code style

### General

- TypeScript strict mode. No `any` unless you're at a wire boundary you can't type.
- Prefer single-quote strings, except inside JSX (double).
- Two-space indents.
- Trailing commas where allowed.
- Functions over classes for new code, except where Zustand actions or React class lifecycles call for them.

### Comments

This repo uses comments to capture *why*, not *what*. Long comment blocks before tricky code blocks are normal. They explain the load-bearing detail, the constraint that motivates the choice, or the constraint that the reader would otherwise miss.

If you remove a comment, you're saying its content is no longer load-bearing. Make sure that's true. If a comment describes an invariant, the invariant should also be in [`docs/GOTCHAS.md`](docs/GOTCHAS.md) so the next agent finds it without reading the file.

### CSS

**Never hard-code hex literals in components.** All colors come from theme tokens via `var(--color-...)`. Themes live under `client/src/themes/definitions/<id>.ts`.

Fonts come from theme tokens too: `var(--font-display)` for terminal/UI labels (small caps, letter-spaced), `var(--font-body)` for prose, `var(--font-code)` for code. Operators can override the active theme's font stack with a curated pack via Settings, FONT PACK OVERRIDE; the substitution is global across all themes.

### Logging

Server-side logs go to stdout; the dev launcher captures them at `$XDG_CACHE_HOME/arco/arco.log`, service mode sends them to journald plus the rotating `~/.arco/logs/`. Incognito workflows suppress workflow-scoped log lines; do not add a logging path that bypasses the console tee.

Use `console.log('[arco] [<wfid-prefix>] <message>')` for workflow-scoped logs and `console.log('[arco] <message>')` for global ones. Do not bring in a logging library; the existing pattern is enough for the scale Arco operates at.

### Naming

Use `primary*` identifiers for workflow roles. Do not reintroduce `orchestrator*` names; the persisted store keys and protocol rely on the current names.

### Cross-platform

See [`docs/GOTCHAS.md`](docs/GOTCHAS.md) "Cross-platform" section. Briefly:

- No `setsid` binary: use `spawn(..., { detached: true })`.
- Bash 3.2 in scripts (macOS default). No bash-4 features.
- `/proc/` reads need a platform check.
- `pkill -f` matches differently on Linux vs macOS.

---

## Extending Arco

Six implementation recipes are maintained in [`docs/EXTENDING.md`](docs/EXTENDING.md):

- [Add a provider](docs/EXTENDING.md#adding-a-new-provider).
- [Add a primitive](docs/EXTENDING.md#adding-a-new-primitive).
- [Author a skill](docs/EXTENDING.md#authoring-an-arco-skill).
- [Add a theme](docs/EXTENDING.md#adding-a-new-theme).
- [Add a shader](docs/EXTENDING.md#adding-a-shader).
- [Add a right-panel tab](docs/EXTENDING.md#adding-a-right-panel-tab).

The recipes are unchanged and remain grouped by extension point.

## Working with the WS protocol

### Client -> Server

Send via `wsRef.current?.send(JSON.stringify({ type: 'foo', ... }))`. The dispatcher in `useWebSocket.ts` doesn't help with sends; senders are scattered across components (each composer button, the workflow creator, the recalibrate button, etc.).

### Server -> Client

Add a case to the switch in `client/src/ws/handleServerMessage.ts` (`useWebSocket.ts` owns the socket and hands frames to it). The Math.max-based `lastSeq` update is automatic. Only the per-message-type state mutation needs handling.

### Persistence

If your message has a `workflowId`, it's automatically stamped with `seq` and persisted in `events.jsonl` by `persistAndStampSeq()`. If you specifically want it transient (broadcast but not persisted, for example `quota_status` or `context_usage`), use `broadcastTransient()` instead of `send()`.

See [`docs/PROTOCOL.md`](docs/PROTOCOL.md) for the persisted-vs-transient breakdown.

---

## Coordination

Keep each issue and pull request focused on one change. Describe affected behavior, compatibility constraints, and the checks run. Use synthetic projects and provider fixtures; do not use paid provider calls or copy credentials. Maintainers review the full change and may ask for one correction round before accepting it.

Before starting, comment "I'll work on this" on the issue so others do not duplicate the work. If work stops, say so on the issue.

## Commit / PR conventions

The repo's commit-message format:

```text
Subject prefix: concise description in active voice

Optional body explaining the WHY. Wrap at 80 chars. Bullet points
for multi-part changes. Do not add co-author or tool-attribution trailers.
```

Example subjects:

```text
Restart: SIGKILL the dev tree and tighten kill-vs-respawn timing
Shaders: highp + bounded hash inputs to prevent long-uptime freeze
Theme system overhaul: new themes, shaders, header chips
```

Pull requests are welcome. Include a concise change summary, verification results, and any remaining limitations. Hosted CI does not run on pull requests; a maintainer starts it by hand after review.

---

## DEVLOG

Significant changes get an entry in [`DEVLOG.md`](DEVLOG.md), a newest-first index of monthly archives under `devlog/YYYY-MM.md`, labelled with the full English month and year. Add the entry to the current month's archive in the same commit as the change; a commit that changes several behaviors adds several entries. Each entry names the user-visible behavior, the controls, commands, scripts, settings or files it touches, what was checked and how, what failed, and what remains, in roughly 150 to 300 words. An entry that could describe any project is rejected.

## Local gate and hooks

Before a change commit, run `npm run build`, `npm run typecheck`, `npm run test:unit`, `npm run audit:public -- --tree` and `npm run docs:check`, plus the browser or smoke suite the change touches. The repository hooks in `.githooks` run the staged public-safety audit, the commit identity check and the devlog requirement on every commit, and audit the pushed history on push.
Optional local pattern files live in the common Git directory, so linked worktrees use the same lists. `private-patterns` matches case-insensitive substrings in audit scopes; `private-patterns-tree` uses the same one-term-per-line format but applies only to tree, staged and package scans, not history or push scans. Use `private-words` for short terms that need whole-word matching, avoiding incidental matches inside hashes and other identifiers. These lists are local and are not tracked.
The optional `.git/private-words` file contains one local word or phrase per line. The tree audit and pre-commit staged audit reject case-insensitive whole-word matches without printing the configured terms. Linked worktrees use the common Git directory. An absent file is ignored; this check does not scan history or push objects.

## Public-safety rules

- Tracked files, commit messages and devlog entries contain no secrets, tokens, private hostnames, IP addresses, usernames, local paths, screenshots or recordings showing local paths, or personal data.
- They do not describe a contributor's own machines or setup, name private projects, or quote people. Examples use generic placeholders.
- Prose uses an impersonal voice and ASCII punctuation. The audit rejects typographic punctuation in added Markdown lines and in commit messages.
- Local agent instruction files and directories (for example `AGENTS.md`, `CLAUDE.md`, `.claude/`, `.codex/`, `.cursor/`) are machine-local, are ignored by Git and are never tracked. The audit rejects them.

---

## Cross-references

- [README](README.md): user-facing introduction
- [Documentation style](docs/STYLE.md): page structure, density, and formatting for guides and the in-app manual
- [Architecture](docs/ARCHITECTURE.md): system map
- [Protocol](docs/PROTOCOL.md): WS message reference
- [Providers](docs/PROVIDERS.md): per-provider deep dive
- [Primitives](docs/PRIMITIVES.md): Review/Handoff/Spawn
- [Persistence](docs/PERSISTENCE.md): disk layout
- [Client](docs/CLIENT.md): store, components, themes
- [Operations](docs/OPERATIONS.md): running, stopping, recovery
- [Gotchas](docs/GOTCHAS.md): invariants and "don't regress"
- [Glossary](docs/GLOSSARY.md): terminology

## Releases

A user-visible change adds a concise bullet under `## Unreleased` in
[CHANGELOG.md](CHANGELOG.md) in the same commit. Use Added, Changed, Fixed, or
Removed, describe the effect on a user, and leave implementation evidence in the
development log. Keep the root, shared, server, and client package versions in
sync; the unit suite checks them.

The maintainer cuts a release after the operator confirms the version. Before 1.0,
a minor version identifies a feature or behavior change; a patch identifies a fix
or documentation update. Complete the per-change checks and review the release
branch. With operator
approval, put `[skip ci]` in the final landing commit message for a release
using one hosted run. Fast-forward clean `main` to that reviewed branch, push
`main` and confirm it matches the fetched `origin/main`. The marker suppresses
ordinary push CI for that landing commit. Leave it off ordinary changes.

```sh
git fetch origin main
node scripts/release.mjs patch --entry-file ../release-entry.md --skip-ci --dry-run
node scripts/release.mjs patch --entry-file ../release-entry.md --skip-ci
```

The inaugural release is the one exception to the bump and empty-Unreleased rules:
when there are no local version tags, `node scripts/release.mjs 0.1.0 --entry-file ../release-entry.md` uses the
already seeded `v0.1.0` notes and retains the package version. It requires an
empty Unreleased section and no other release sections. Any pending changes must
be reviewed before that tag is cut.

Use `minor`, `major`, or an explicit newer `X.Y.Z` instead of `patch` when
appropriate. Unreleased must contain a change bullet. Write the finished UTF-8
release entry body to a file outside the checkout or in an ignored local
folder, so it does not make the tree dirty. The examples use a file beside the
checkout. The script generates its dated heading and separator; do not include
them in the input. Links in the body must resolve from the devlog archive.
The file is read before any tracked edit. File mode opens no editor and does
not append the changelog bullets again. The dry run prints the
exact planned edits and tag message without changing files.

The command prints the entry word count against 150-300 words, configured and
release identities, hooks status and lockfile workspace consistency. Entry
length, hooks status, identity and lock-version differences are diagnostics,
not new refusals. Existing clean-tree, main/origin-main, version, changelog,
complete-entry and unique-tag requirements remain, with repair instructions.
The origin/main comparison uses the locally fetched ref. The command uses
that ref without fetching or inspecting hosted runs. The combined Release run
checks the tag after it is pushed.

The real invocation rolls the changelog, updates all four manifests and their
lockfile entries, and prepends the supplied entry. For interactive editing use
`--edit-entry` instead of `--entry-file`; it opens the stub in `GIT_EDITOR` or
`core.editor`. Complete the entry and remove `RELEASE_ENTRY_REQUIRED`. An
unchanged stub or failed editor prevents the commit; edits remain for review
and recovery. A failure states whether files were written or a release commit
already exists. The script never resets files, deletes a tag or retries a
failed release automatically.

The script commits `Release vX.Y.Z` with the project identity and creates the
annotated `vX.Y.Z` tag from the changelog section. `--skip-ci` adds `[skip ci]`
to the release commit to suppress the second push CI run. The maintainer reviews
the release diff and tag, then pushes both and starts Release on the tag:

```sh
git show --stat HEAD
git show HEAD
git tag -n99 vX.Y.Z
git push origin main vX.Y.Z
gh workflow run release.yml --ref vX.Y.Z
```

Replace `vX.Y.Z` with the reviewed tag. Release checks that the tag matches
the package version. It calls CI for builds, unit tests and package installs on
Linux, macOS and Windows. Browser tests on Linux and Windows are required.
The macOS browser job is best effort. Once the required jobs pass, Release
assembles and audits the npm archive, then publishes the GitHub Release with
`arco-release.tgz` attached using the built-in token.
When `arco-workbench` already exists on npm, Release stages the same package with
`npm stage publish` through npm trusted publishing in the GitHub environment
`npm`, and the maintainer approves the staged package on npmjs.com. Failed
publishing is recovered through the workflow; the release script does not
overwrite an existing local tag. See [Updating Arco](docs/OPERATIONS.md#updating-arco)
for installs and updates. The release notes can be
inspected independently with `node scripts/release/notes.mjs vX.Y.Z`. After
checking the installed update and deleting the merged release branch, create
the next release branch only when its version is agreed. The command prints
these remaining commands but never executes them.

On Linux, `ARCO_TEST_PER_FILE=1` uses the same network namespace isolation as the aggregate unit runner. `ARCO_TEST_REQUIRE_NETNS=1` refuses a run when that isolation is unavailable.

# Arco

**A local workbench for building and operating software with provider-backed agents, shared project tools, and a voice operator.**

![Arco Home with open work and project folders](docs/images/home.webp)

![Arco cluster with four members, a conversation, and a task board](docs/images/cluster.webp)

[Getting started](docs/GETTING_STARTED.md) |
[Docker](docs/DOCKER.md) |
[Documentation index](docs/INDEX.md) |
[Settings guide](docs/SETTINGS.md) |
[Contributing](CONTRIBUTING.md) |
[Extending Arco](docs/EXTENDING.md) |
[Issues](https://github.com/ghreprimand/arco/issues)

Arco brings project-aware agent conversations, saved chat, terminals, files, Git,
preview, and multi-agent clusters into one browser interface. Work stays attached
to its project, with conversations and artifacts available to resume later.
The operator chooses providers, models, tools, and which automation to enable;
Computer is the voice operator for the same workbench; it also accepts typed requests.
Arco runs locally and connects to provider accounts or local model services.
A model, provider subscription, and credentials are not bundled.
Built-in skills include third-party playbooks; see [third-party notices](THIRD_PARTY_NOTICES).

## Install

The npm package is the normal native install on Linux, macOS, and Windows. It
provides a per-user background service and local desktop integration. Docker is
the secondary path for an isolated Linux container with explicit project
mounts.

### Native package

**Prerequisite:** Node.js 24 or 26. On Windows, also Git for Windows; see
[Before starting](docs/GETTING_STARTED.md#before-starting) for how Arco finds Git Bash.

```sh
npm install -g arco-workbench
arco setup
```

> **Warning:** When Arco is already installed, do not run
> `npm install -g arco-workbench` over it. Update with `arco update`, or use
> **UPDATE AND RESTART** from the version box, a release toast, or Settings. See
> [Updating Arco](docs/OPERATIONS.md#updating-arco).

`arco setup` asks before installing the per-user service and an application
shortcut, then starts the service and opens Arco. Use the shortcut or
`arco open` for an app window, or `arco start` for a foreground run. The
[service guide](docs/SERVICE_MODE.md) covers the service on each system,
`arco service` commands, app window browsers and saved environment settings.

| Command | Purpose |
| --- | --- |
| `arco update` | Install the latest stable package with rollback protection |
| `arco voice setup` | Install local voice components; requires `uv` |
| `arco version` | Print the installed version |
| `arco doctor` | Check the runtime, providers, port, and service |
| `arco storage unseal` | Write compressed conversation logs back to plain files before installing an older release; run with Arco stopped |

When an install or update fails, see
[Packaged install](docs/OPERATIONS.md#packaged-install) for npm permission
errors and native module repair,
[Windows install and launcher recovery](docs/OPERATIONS.md#windows-install-and-launcher-recovery)
for launcher conflicts, and
[Before a fresh install: remove older copies](docs/OPERATIONS.md#before-a-fresh-install-remove-older-copies).
To remove Arco, see [Uninstall](docs/OPERATIONS.md#uninstall).

On first run, **Welcome to Arco** helps add project folders and connect a
provider; every step can be skipped. [Getting started](docs/GETTING_STARTED.md)
continues through Connections, the first project, chat, clusters, voice, and
backup.

### Docker

**Prerequisites:** Docker with Compose support. Clone the repository
(`git clone https://github.com/ghreprimand/arco.git`) and enter its directory.
Check out the newest release tag, replacing `vX.Y.Z` with the first tag listed:

```sh
git fetch --tags origin
git tag --list "v*" --sort=-v:refname
git checkout --detach vX.Y.Z
```

Copy `.env.example` to `.env`, create the mounted `projects` folder, then build
and start:

```sh
mkdir projects
docker compose up -d --build
```

Open <http://localhost:3001>. Settings and provider sign-in persist in a named
volume, and only mounted folders are visible. The [Docker guide](docs/DOCKER.md)
covers provider sign-in inside the container, other project folders, backups,
updates, and container limits.

### From source for contributors

Source runs require Node.js 24 or 26, npm, Git, and Python 3 plus a C/C++
toolchain when a native dependency lacks a prebuilt binary. Keep `NODE_ENV`
unset while installing development dependencies.

```sh
git clone https://github.com/ghreprimand/arco.git
cd arco
npm run arco:update
npm ci --include=dev
npm run build
```

Use `npm start` for a foreground production build or `npm run dev` for
development. Source checkouts update with `npm run arco:update`. The
[service guide](docs/SERVICE_MODE.md) covers running a source checkout as a
service.

## Run and configure

- **Settings:** Appearance, Projects, Providers and models, Agents and clusters,
  Voice, Notifications, Files and media, and Advanced, with search across them.
  Per-workflow provider, model, effort, and tool controls live in **CONFIG**.
  See the [Settings guide](docs/SETTINGS.md).
- **Storage:** global state lives in `~/.arco` (`%USERPROFILE%\.arco` on
  Windows) unless `ARCO_HOME` is set. Each project gets a local `.arco` folder
  that is not committed. Keep files you want in the project tree. See
  [Persistence](docs/PERSISTENCE.md), [Backup](docs/BACKUP.md) and the
  [storage guide](docs/STORAGE_PLAN.md).
- **Network use:** model requests go to the chosen provider under its terms.
  Arco checks for a newer release after boot and every six hours; it never
  downloads or installs one without a request. Arco does not upload project
  folders for telemetry. See
  [Release-check privacy and opt-out](docs/OPERATIONS.md#release-check-privacy-and-opt-out).
- **Exposure:** the production server listens on this computer only by default.
  Read [Exposure posture](docs/OPERATIONS.md#exposure-posture) before making it
  reachable elsewhere. Live PREVIEW uses ports 4300-4309; see
  [preview access and firewall steps](docs/REMOTE_MANAGEMENT.md#preview-ports-and-firewalls).

## Highlights

| Area | What it offers | Guide |
| --- | --- | --- |
| Home | Project locations, bookmarks, open work and saved sessions | [Getting started](docs/GETTING_STARTED.md) |
| Providers | Claude, Codex, Cursor, Gemini through Antigravity CLI, Ollama, LM Studio, llama.cpp, OpenRouter and ALLMODELS (API keys); Strata and DeepSeek through Xolotl are optional external services | [Providers](docs/PROVIDERS.md) |
| Conversations | Interrupt and correct a turn, queued follow-ups, PLAN FIRST, file links that open in the viewer | [Interrupt and send](docs/PROVIDERS.md#interrupt-and-send) / [Workspace Outputs](docs/OUTPUTS.md) |
| Clusters and plans | Role templates, a director, task boards, peer mail, plans, Work size and AUTO-PICKUP | [Task ledger](docs/TASK_LEDGER.md) / [Plan or board?](docs/PLAN_OR_BOARD.md) |
| Operator actions | Review, SECOND OPINION, Research, Handoff and Spawn | [Operator actions](docs/OPERATOR_ACTIONS.md) / [Research](docs/RESEARCH.md) |
| Utility agent | BRIEF, CATCH ME UP and TIDY on one chosen provider and model | [Utility agent](docs/SETTINGS.md#utility-agent) |
| Storage | MEMORY > USAGE and ARTIFACTS > STORAGE measure disk use; scratch, archive and delete only on request | [Storage guide](docs/STORAGE_PLAN.md) |
| Working tools | Terminal, Git workbench, checkpoints and Preview | [Git workbench](docs/GIT_WORKBENCH.md) / [Preview](docs/PREVIEW_VERIFY.md) |
| Knowledge | Project notes and Recall search over saved conversations | [Knowledge](docs/KNOWLEDGE.md) / [Recall](docs/RECALL.md) |
| Computer and voice | Spoken or typed requests, local recognition and speech replies | [Voice](docs/VOICE.md) |
| Phone | `/mobile` view and UPLOAD FROM PHONE by QR code | [Phone view](docs/GETTING_STARTED.md#use-arco-from-a-phone) / [Upload from phone](docs/OPERATIONS.md#upload-from-phone) |
| Appearance and help | Themes, font packs, four layout modes, an in-app MANUAL and contextual help | [Settings](docs/SETTINGS.md) |

The [feature reference](docs/FEATURES.md) is the complete tour, including
context management, goal runs, safety gates, local services, and explicit limits
on automation.

## Platform support and status

Hosted CI runs automated checks on Linux, macOS, and Windows. Voice components
download on request. [Development status](docs/DEVELOPMENT_STATUS.md)
summarizes capabilities and checks. Provider availability depends on account
access, installed tools, and reachable local services; support for an Agent tab
does not imply support for every Chat or cluster mode. The
[provider reference](docs/PROVIDERS.md) records those boundaries.

## Build and test

From a checkout with dependencies installed:

```sh
npm run build
npm run typecheck
npm run test:unit
npm run audit:public
npm run docs:check
```

Run the browser or smoke suite covering the changed area as well. The
[contribution guide](CONTRIBUTING.md) describes development setup, test suites,
public-safety checks, and how to add providers or primitives. For hot-reload
development, use `npm run dev` and open <http://localhost:5173>; the
development client listens on all interfaces, so read
[Exposure posture](docs/OPERATIONS.md#exposure-posture) first.

## Documentation

The in-app **MANUAL** and contextual help cover workbench controls without
leaving the interface. In the repository:

- [Getting started](docs/GETTING_STARTED.md) and [Docker](docs/DOCKER.md)
- [Feature reference](docs/FEATURES.md) and [operator actions](docs/OPERATOR_ACTIONS.md)
- [Settings guide](docs/SETTINGS.md) and [provider reference](docs/PROVIDERS.md)
- [Chat](docs/CHAT.md), [terminal](docs/TERMINAL.md), and [Git workbench](docs/GIT_WORKBENCH.md)
- [Voice and Computer](docs/VOICE.md) and [media studio](docs/MEDIA_STUDIO.md)
- [Task ledger and clusters](docs/TASK_LEDGER.md), [Knowledge](docs/KNOWLEDGE.md), and [Recall](docs/RECALL.md)
- [Operations and configuration](docs/OPERATIONS.md), [persistence](docs/PERSISTENCE.md), [storage](docs/STORAGE_PLAN.md), and [backup](docs/BACKUP.md)
- [Architecture](docs/ARCHITECTURE.md), [repository layout](docs/REPO_LAYOUT.md), and [development history](DEVLOG.md)

[Complete index](docs/INDEX.md)

## Contributing, security, and license

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution scope, development
workflow, validation requirements, and public-repository safety rules. Report
bugs, propose changes, or ask for help through the
[bug-report](https://github.com/ghreprimand/arco/issues/new?template=bug_report.yml),
[change-proposal](https://github.com/ghreprimand/arco/issues/new?template=change_proposal.yml),
or [question](https://github.com/ghreprimand/arco/issues/new?template=question.yml) form.
Report vulnerabilities privately through the process in
[SECURITY.md](SECURITY.md#reporting-a-vulnerability).

Arco is licensed under **GPL-3.0-only**. The source may be used, studied, shared,
and modified under that license; distributed modifications must use the same
license. See [LICENSE](LICENSE). Bundled assets and downloaded speech components
have their own notices and applicable terms; see
[voice component notices](docs/VOICE.md) and the
[bundled background terms](client/public/backgrounds/LICENSE).

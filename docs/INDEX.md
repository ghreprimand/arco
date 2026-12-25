# Documentation index

## Start here

- [README](../README.md): project overview, provider list, platform status, and quick start.
- [Getting started](GETTING_STARTED.md): install, connect a provider, start a chat, create a cluster, set up voice, and back up state.
- [Documentation style](STYLE.md): page structure, density, formatting, and loss-prevention rules for guides and the in-app manual.
- [Development status](DEVELOPMENT_STATUS.md): open onboarding, portability, documentation, and release work.
- [Third-party notices](THIRD_PARTY.md): bundled asset licenses and locally downloaded voice components.
- [Documentation index](INDEX.md): the full reference list.

## Using Arco

- [Feature reference](FEATURES.md): complete feature tour and explicit operating boundaries, including the utility agent, BRIEF, CATCH ME UP, TIDY, and the version box.
- [Operator actions](OPERATOR_ACTIONS.md): actions, right-panel tabs, clusters, and plans.
- [Settings guide](SETTINGS.md): categories, controls, scope, and the utility agent.
- [Plan or board?](PLAN_OR_BOARD.md): when to use a plan, a task board, or both.
- [Genesis](GENESIS.md): staged ideation, operator-reviewed scaffolding, and Creative mode for exploring alternatives in an existing project.
- [Chat](CHAT.md): saved Chat and Incognito behavior.
- [Terminal](TERMINAL.md): terminal sessions, command prefill, and output sharing.
- [Git workbench](GIT_WORKBENCH.md): diffs, remote comparison, and Git operations.
- [Knowledge](KNOWLEDGE.md): user-managed project notes and bounded context injection.
- [Recall](RECALL.md): session index, summaries, and conversation search.
- [Workspace Outputs](OUTPUTS.md): durable generated-file discovery, conversation file links, preview/edit and safe copy/move.
- [Architecture review](ARCHITECTURE_REVIEW.md): the built-in review skill, the facts Arco gathers, ADD TO PLAN and RECORD DECISION.
- [Media studio](MEDIA_STUDIO.md): image, audio, and video editing.
- [Preview verification](PREVIEW_VERIFY.md): capture and inspect a local preview.
- [Notifications](NOTIFICATIONS.md): in-app notices, category mutes, and optional ntfy transport.

## Providers

- [Providers](PROVIDERS.md): provider setup, authentication, models, and transport behavior.
- Optional external service: [Strata](STRATA.md), for local profile management. The service is installed separately and is not distributed by Arco.
- Optional external service: [DeepSeek through Xolotl](DEEPSEEK.md). Xolotl is installed separately and is not distributed by Arco.
- [Codex code-mode cluster note](CODEX_GPT56_CLUSTER_INCOMPAT.md): find Arco cluster tools inside a Codex `exec` cell.

## Voice and Computer

- [Voice and Computer](VOICE.md): voice setup, microphone controls, speech, privacy, and Computer workflows.

## Clusters and plans

- [Task ledger](TASK_LEDGER.md): project tasks, cluster boards, peer tools, and saved worktrees.
- [Cluster protocol](PROTOCOL_CLUSTER.md): cluster messages and state.
- [Research projects](RESEARCH.md): researchers, rounds with replies held until all are in, blind reports and the research folder.
- [Protocol primitives](PROTOCOL_PRIMITIVES.md): wire contracts for bounded workflows.

## Operations and configuration

- [MCP Registry](MCP_REGISTRY.md): MCP server registration and per-workflow access.
- [Resume index](RESUME_INDEX.md): saved-session titles and resume controls.
- [Operations](OPERATIONS.md): startup, configuration, recovery, and network exposure. Includes [Upload from phone](OPERATIONS.md#upload-from-phone) for the QR path on a private LAN or Tailscale network.
- [Service mode](SERVICE_MODE.md): compiled server and background service lifecycle.
- [Docker](DOCKER.md): container setup, project mounts, provider login, and persistence.
- [Remote Management](REMOTE_MANAGEMENT.md): private-network console, agent, and remote actions.
- [Local services](LOCAL_SERVICES.md): discovery and control of local model/development services.
- [Persistence](PERSISTENCE.md): global and project state, formats, and lifecycle.
- [Backup](BACKUP.md): archive contents, verification, and restore behavior.
- [Checkpoints](CHECKPOINTS.md): project snapshots and recovery.
- [Storage and scratch](STORAGE_PLAN.md): measure disk use, empty scratch folders, KEEP, archive and delete, the disk budget notice, and log sealing.
- [Diagnostics](DIAGNOSTICS.md): runtime health and security posture.

## Internals

- [Repository layout](REPO_LAYOUT.md): source directories and module responsibilities.
- [Architecture](ARCHITECTURE.md): server, client, and subsystem map.
- [Client](CLIENT.md): client state, views, and interaction flows.
- [HTTP API](HTTP_API.md): HTTP endpoints and request/response contracts.
- [Protocol](PROTOCOL.md): client and server WebSocket messages.
- [Primitives](PRIMITIVES.md): Review, Handoff, Spawn, and bounded workflows.
- [LSP diagnostics](LSP.md): language-server integration.
- [Glossary](GLOSSARY.md): product and implementation terms.
- [Gotchas](GOTCHAS.md): load-bearing behavior and regression cautions.
- [Phosphor demo](PHOSPHOR_DEMO.md): isolated theme preview.

## Project

- [Documentation style](STYLE.md): structure and formatting rules for tracked guides and the in-app manual.
- [Contributing](../CONTRIBUTING.md): setup, checks, and contribution requirements.
- [Extending Arco](EXTENDING.md): provider, primitive, skill, theme, shader, and right-panel tab recipes.

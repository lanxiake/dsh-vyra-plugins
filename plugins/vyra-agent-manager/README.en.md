# DSH Agent Manager

[简体中文](README.md) · **English**

A visual agent creation and management panel for DeepSeek Harness. Customize each agent's prompt, capabilities, tool restrictions, skills and collaborators in the UI, or let the main agent create and manage agents in conversation through the `agent_manager` tool using the same rules.

## Installation

```sh
dsh plugin --profile web add dsh-vyra-agent-manager
# DSH Desktop
dsh plugin --profile desktop add dsh-vyra-agent-manager
```

Restart DSH and refresh the page after installing. A new **Agent Manager** entry appears in the sidebar (the `agent-manager` pane in `sidebar.panellist`).

Update and uninstall:

```sh
dsh plugin --profile web update dsh-vyra-agent-manager
dsh plugin --profile web remove dsh-vyra-agent-manager
```

## Features

- **Visual creation and editing**: the right-hand drawer editor is split into Overview / Basics / Prompt / Capabilities / Tools & MCP / Skills / Team, with live required-field status, summary counts and a preview of the plugin rows that will be installed.
- **Unified detail view**: system presets and managed agents share one layout. System presets show whatever capabilities, modules and prompt text can be inferred, mark the rest as not public, and fold the full YAML at the end.
- **Dynamic discovery**: capabilities, global tools, MCP servers and skills come from the live DSH runtime rather than a hardcoded list. Capabilities missing from the runtime are disabled and rejected on save.
- **Real preset installs**: each saved agent is installed as a real `@deepseek-ai/dsh-agent-preset` bundle and can be picked when creating a new session. A lost bundle record can be repaired with **Repair install**, and deleting an agent also removes stale links.
- **AI drafting**: **AI Create** / **AI Edit** on cards, details and the editor opens a new session pre-filled with the goal and current config. The model uses `agent_manager` through `catalog → preview → create/update`; the plugin also registers the `agent-builder` skill describing the field rules.
- **Built-in templates**: Code Reviewer, Research Assistant and Doc Writer come with preset capability sets.
- **In-conversation management**: the main agent can list, read, preview, create, update and delete agents with the `agent_manager` tool.
- **Usage statistics**: a separate Stats tab reads the host session projection cache and aggregates per agent: sessions (root vs team member), turns, steps, model/tool time with averages, input/output/cache tokens, and first/last use. It exports `agent-stats.csv` and refreshes when the window regains focus.
- **One-click new session**: **New session** on cards and details starts a session with that agent through DSH's native `startSession`.
- **Visual design**: gradient avatars, card hover states, semantic colors and DSH theme tokens.

## Agents, Teams and Presets

- An **agent preset** is managed by this plugin and defines a session's initial setup (system prompt + capabilities + tools + skills). After saving, it can be chosen for new sessions and used independently by any number of sessions.
- A **team** is a set of existing agents selected in an agent's config. It requires the `delegation` capability; every member must already exist and cannot include the agent itself. The generated preset sets `allowedAgentPresets` on the `tool-subagent` spawn row for the chosen members and appends a coordinator hint to the system prompt, steering the agent to call members through `subagent`'s `agent_preset` parameter.
- **System presets** (`standard`, `ptc`, `minimal`, `cordis`) are read-only and cannot be edited or deleted. A new agent's ID cannot collide with a system preset or another managed agent.

## Capabilities

Capability definitions mirror the shipped `standard` preset and are checked against the live runtime composition on save:

| Capability ID | Label | Group | Risk | Tools |
|---|---|---|---|---|
| `files` | File read/write and search | Files & commands | write | `read`, `write`, `edit`, `glob`, `grep` |
| `shell` | PowerShell shell / Shell | Files & commands | exec | `pwsh` / `bash` |
| `jobs` | Background jobs | Files & commands | none | `job_list`, `job_output`, `job_kill` |
| `web` | Web search and fetch | Network & info | none | `web_search`, `web_fetch` |
| `skills` | Skills | Network & info | none | `skill` |
| `delegation` | Subagents and workflows | Collaboration & automation | exec | `subagent`, `subagent_fork`, `workflow` |
| `schedule` | Scheduled tasks | Collaboration & automation | none | scheduling tools |
| `goal` | Long-running goals | Collaboration & automation | none | goal tools |
| `todo` | Task checklist | Session & interaction | none | `todo_write` |
| `ask-user` | Ask the user | Session & interaction | none | `ask_user_question` |
| `present` | Deliver files | Session & interaction | none | `present` |
| `plugin-manager` | Plugin management | Extensions | admin | `plugin_manager` (profile context only) |

The exact tools, MCP servers and skills shown in the UI reflect the current runtime; a capability whose module is missing cannot be saved.

## Fields and Validation

An agent needs an ID, name, description, summary, usage notes and system prompt, plus optional capabilities, skills, team, denied tools and denied MCP servers. Server-side rules:

- `id`: `^[a-z][a-z0-9-]{1,39}$`, not a reserved ID (`standard`, `ptc`, `minimal`, `cordis`) and not an existing managed agent.
- Length limits: name ≤ 40, description ≤ 300, summary ≤ 600, usage ≤ 1200, system prompt ≤ 20000.
- The system prompt must not contain `{{` or `}}` (the template engine would parse them).
- Capability IDs must exist and be available in the live runtime. A team requires `delegation`; members must exist and cannot be self.
- Unknown tools in `denyTools` and unknown servers in `denyMcp` are filtered and reported as warnings.
- Deleting or overwriting is refused, with a reason, for protected non-removable bundles, client-installed bundles, or agents that are currently running.

Saving returns `application`: `applied` means ready immediately; `restart-required` means DSH must be restarted before the preset appears, with a warning attached. Deleting removes the bundle, prunes a stale `@local/agent-preset-<id>` link under the profile's `node_modules/@local` and deletes the preset directory; if the bundle was already missing it returns `pruned: true`.

## Generated Agent Bundle

A managed preset is written to `$DSH_HOME/agent-manager/presets/<id>/` under package name `@local/agent-preset-<id>`:

```text
<id>/
├── package.json
├── cordis.patch.yml      # one preset-<id> row using @deepseek-ai/dsh-agent-preset
├── locale/en.json
├── locale/zh.json
├── icon.svg              # hue-from-id hash avatar with the name's first letter
├── agent.json            # full editable spec
└── README.md             # name, description, mode notes and usage
```

The plugin rows start from baseline rows (`agent-instructions`, `time-context`, the compaction group), add modules for selected capabilities, and add a `tool-policy` row when `denyTools` or `denyMcp` is set. The system prompt is prefixed with a skills hint (prefer loading these skills for relevant tasks) and, when a team is configured, a coordinator hint.

## UI Overview

- **List view**: search and scope filter (All / Mine / System). Cards show status (system preset, external preset, active, inactive, needs repair), skill/team/deny counts, and "chat only, no tools" when no capability is enabled.
- **Actions**: New session, Edit, Delete (second confirmation required), Details, Repair install, View details, AI Create, AI Edit.
- **Stats**: per-agent aggregates split into root sessions and team-member sessions. Data comes from the host's session projection cache (`$DSH_HOME/storages/session_projcache/sessions/*.json`), updates after each turn, and exports as `agent-stats.csv`.

## RPC API

The host registers the exact route `POST /api/agent-manager/rpc`. It requires an authenticated browser session (401 otherwise), responds with `no-store`, and reports operation errors as HTTP 200 with `{ "ok": false, "error": "..." }`.

```json
// Catalog: capabilities, global tools, MCP servers, skills, platform
{ "op": "meta" }

// List managed and system presets
{ "op": "agents" }

// Read one agent; system presets return modules, YAML and capabilities
{ "op": "get", "id": "<agent-id>" }

// Validate and return the plugin rows that would be generated
{ "op": "preview", "agent": { /* spec */ } }

// Create or update
{ "op": "save", "agent": { /* spec */ }, "create": true }

// Delete
{ "op": "delete", "id": "<agent-id>" }

// Usage statistics
{ "op": "stats" }
```

`meta` returns `{ capabilities, tools, mcpServers, skills, platform }`; `save` returns `{ id, application, dir, warnings, spec }`; `delete` returns `{ id, pruned }`; `stats` returns an empty result with `unavailable: true` when the projection cache directory does not exist.

## Agent Tool

The main agent calls `agent_manager({ action, ... })` with `action` equal to `catalog`, `list`, `get`, `preview`, `create`, `update` or `delete`:

- Inputs: `id`, `name`, `description`, `summary`, `usage`, `system_prompt`, `capabilities`, `deny_tools`, `deny_mcp`, `skills`, `team`.
- Output includes the current global tools, MCP servers and skills. Reading a system preset truncates YAML to 8000 characters.
- A successful `create` / `update` notes that the agent can be selected when starting a new session.

## Project Layout

```text
vyra-agent-manager/
├── package.json          # manifest and exports (. / ./client / ./tool-policy / ./locale/*.json / ./icon)
├── cordis.patch.yml      # host plugin row
├── index.js              # host entry: RPC route, agent_manager tool, skill injection
├── core.js               # agent CRUD, validation, bundle generation, system presets, stats
├── tool.js               # agent_manager tool definition
├── tool-policy.js        # mountable plugin that denies selected global tools per agent
├── client.js             # sidebar pane: list, detail, drawer editor, stats view
├── test/                 # node --test cases
├── icon.svg              # sidebar icon
├── assets/qq-group.png   # community QR code
└── locale/{en,zh}.json   # plugin metadata
```

## Development and Tests

```sh
npm test                  # node --test test/core.test.mjs test/client.test.mjs
node --check index.js && node --check core.js && node --check tool.js && node --check client.js
```

## Troubleshooting

**RPC returns 401**: the route requires an authenticated browser session. Shell requests need credentials; call it from an authenticated page context.

**A saved preset does not appear**: inspect `application`. `restart-required` means a full DSH restart is needed before the preset is listed.

**A capability is greyed out**: the live preset composition lacks its modules, or the environment does not provide it (for example `plugin-manager`, which is profile-only).

**A card asks for repair**: a profile restore or similar operation lost the bundle record. Click **Repair install** to re-register it; deleting an unused agent removes both the directory and stale links.

**Delete is refused**: the agent contains protected plugins, is provided by a client install, or is still running. Follow the reason shown and retry.

## License

[MIT](./LICENSE)

## Community

Questions, feature requests or just curious how others use it? Join the QQ group: 1121362543.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

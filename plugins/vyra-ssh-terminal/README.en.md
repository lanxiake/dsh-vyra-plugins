# dsh-vyra-ssh-terminal · SSH Terminal

[简体中文](README.md) · **English**

**Bring an SSH terminal into DSH** — connection profiles, SFTP, resource monitoring, and **working on the same machine together with AI**. Passwords go only into DSH's credentials service; profile files contain no secrets.

```sh
dsh plugin --profile web add dsh-vyra-ssh-terminal
```

## What problem does it solve?

Operating a remote machine from inside DSH usually means switching to a terminal window and pasting results back. This plugin lets the model and you work in the same interface:

| Capability | Description |
|---|---|
| **Connection profiles** | Host, port (default 22), username, authentication (password / private key / SSH Agent); can bind a local interface or address as the egress (VPS/VPN lease changes are followed); folder grouping and moving |
| **Host key pinning** | Records the SHA-256 fingerprint on first connect; later changes reject the connection and raise an alert |
| **SFTP** | Browse, upload (with live progress), download, create directory, rename, delete, change permissions (644 / 755 / 4755, etc.), inline text editing |
| **Import** | Bulk import from `~/.ssh/config`, LiteShell, FinalShell, or backup files (duplicates skipped automatically) |
| **Export / backup** | Export a single connection, a folder, or all connections as LiteShell-compatible JSON; private keys inlined, passwords optionally encrypted with a passphrase; the Host writes directly to disk and can open the target folder |
| **Local passwordless login** | One click to generate a local key, upload `authorized_keys`, verify login, and write a `~/.ssh/config` alias |
| **Resource monitoring** | Samples every 2 seconds: CPU / load, memory, swap, network, disk I/O + GPU / NPU / partitions / top processes / interfaces / latency (TCP handshake, 30-second cache), with warning bars |
| **AI assistant** | Uses the DSH model and types commands into the terminal you can see; also available through independent Agent tools |
| **Command history and audit** | Keeps up to 300 commands per connection; connections and commands are written to the audit log |

> This plugin does **not** include built-in port forwarding or jump-host management. When needed, use `ssh -L` / `ProxyJump` and other native options directly in the terminal.

## AI assistant

By default it uses the provider you selected under DSH "Settings → Models", so no extra key is needed.

The key design is that **the AI and you are on the same machine**: panel AI commands are typed into **the terminal in front of you** through `terminals.runInShell`, so the working directory after `cd` and exported environment variables are shared between you and the model; you can also watch it run in real time. For scenarios that must not touch the user's terminal, the AI can use `exec_detached` over an independent SSH channel.

- **Steps that need discussion pause**: delete / overwrite commands show an approval card and wait for your click
- **Classification is based only on command text**: saying "this is safe" in a prompt cannot bypass it; `gate.js` classifies commands as `safe` / `risky` / `destructive` / `critical`
- **Three gate modes**: loose (default, blocks critical + destructive) / normal (also risky) / strict (confirm every command)
- **Read-only tools pass automatically**: `ls` / `cat` / `monitor` / `read_output` / `list_connections`; transfers such as upload and download always require confirmation
- **Oversized output spills to disk**: when a single tool result exceeds 30,000 characters, only the first 100 lines + last 50 lines are kept; the full content is read back by handle with `read_output`; at most 12 tool-call steps per turn
- **Conversations are saved automatically**: each round is persisted to `agent-history.json`, and `☰` lets you go back and **really continue the conversation** (restoring context, not just redrawing text)
- **Stop**: aborts the model request; SFTP transfers already running are not interrupted

### Agent tools

Besides panel AI, the plugin registers five tools with DSH (using an independent SSH session pool that does not affect terminals open by the user):

| Tool | Description |
|---|---|
| `ssh_list_connections` | List configured connections (name, host, username, auth type only; no passwords) |
| `ssh_exec` | Run a shell command remotely and return stdout / stderr / exit code; timeout defaults to 120 seconds, maximum 3600 seconds; output is truncated at 200,000 characters and password arguments are redacted |
| `ssh_list_files` | List a remote directory over SFTP |
| `ssh_read_file` | Read a remote text file, up to 200,000 bytes; rejects binary files |
| `ssh_write_file` | Write a remote text file: writes a temporary file then renames it, preserving the old file's permissions; **always requires user confirmation** |

All `ssh_*` tools go through the `tools/pre-execute` approval hook before execution; the pure function in `gate.js` decides whether user confirmation is needed. Failures return `{ ok:false, error_code, detail, suggestion }` consistently; common codes include `unknown_connection` (with `candidates`), `needs_password`, `host_key_changed`, `timeout`, `too_large`, `binary_file`, and `sftp_error`.

## How credentials are stored

**Passwords and private-key passphrases are written only to DSH's credentials service** (keys `ssh-terminal/c-<id>-password` and `ssh-terminal/c-<id>-key-passphrase`). The connection profile (`$DSH_HOME/ssh-terminal/connections.json`, also honouring `DSH_PROFILE_DIR`, written atomically with mode 0600) stores only host, username, folder, and auth configuration. The panel shows only "has a password set" and never echoes it.

Connection profile fields: `id`, `name`, `host`, `port` (default 22), `username`, `authType` (`password` / `key` / `agent`), `privateKeyPath`, `folderId`, `localIface`, `localAddress`, `hostKeyFingerprint`. Folders can be nested; deleting a folder cascades to its subfolders, connections, and their credentials. Private keys from a backup import are extracted to `ssh-terminal/keys` in the same directory.

## Usage

Open the panel from "SSH" in the sidebar. Create a connection → enter host and username → enter password (stored in the credentials service) → connect.

Once connected, the toolbar has: Files / Monitor / AI / History / Find / Log / Clear / Disconnect. Press `Ctrl+/` to see all shortcuts (split into "handled by this plugin" and "passed to the remote shell").

### Shortcuts (excerpt)

- `Ctrl+T` new connection, `Ctrl+B` collapse/expand connection list, `Ctrl+F` search connections, `Ctrl+K` command palette
- `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tabs, `Ctrl+1…9` jump to tab N, `Ctrl+Shift+W` close current tab
- `Ctrl+Shift+B` file panel, `Ctrl+Shift+M` resource monitor, `Ctrl+Shift+A` AI assistant, `Ctrl+Shift+H` command history
- `Ctrl+Shift+F` find in terminal, `Ctrl+Shift+K` clear screen, `Ctrl+Shift+L` log
- `Ctrl+S` in the editor saves back to the server; `Ctrl+R` is left to the remote shell's history search

### Panel features

- **Terminal**: xterm.js (vendored, no network load), multiple tabs, find, log, command history, and command palette
- **File panel**: drop files to upload, with a live progress bar at the bottom (name, direction, percentage, success/failure reason); progress persists when switching tabs and coming back; row actions support download, permissions, rename, delete; double-click a text file to edit inline, and `Ctrl+S` save detects concurrent changes by others
- **Resource monitor**: main cards are CPU (with load), memory, swap, network, and disk I/O; collapsible GPU, NPU (Ascend), disk partitions, top processes, interface details, and latency; a warning bar appears at the top when CPU / memory / disk are under pressure
- **Export**: right-click a single connection, an entire folder, or all connections to export; saved to the "Downloads" folder or an absolute path chosen by the user, with a timestamped filename, reports the full saved path, and can open the containing folder with the file selected

## Host routes and endpoints

All HTTP routes are registered as exact routes on the Host `webServer` under `/api/ssh-terminal/` and rely on the browser's own authentication; the request body limit is 1 MiB.

| Group | Routes |
|---|---|
| Connections and folders | `tree`, `upsert`, `delete`, `duplicate`, `move`, `folder/save`, `folder/delete` |
| Import and export | `import/ssh-config`, `import/liteshell`, `import/file`, `export`, `export/preview`, `export/save`, `export/reveal` |
| Local network and passwordless | `net/interfaces`, `passwordless` |
| Terminal | `terminal/open`, `terminal/events` (SSE stream), `terminal/input`, `terminal/resize`, `terminal/close`, `terminal/run` (panel AI executes commands in the visible terminal) |
| Monitoring and history | `monitor`, `history` |
| Files (SFTP) | `files/list`, `files/download`, `files/upload`, `files/mkdir`, `files/rename`, `files/delete`, `files/read`, `files/write`, `files/chmod` |
| AI assistant | `ai/models`, `ai/send`, `ai/stop`, `ai/approve`, `ai/history`, `ai/events`, `ai/new`, `ai/restore`, `ai/delete` |
| Static assets | `xterm.js`, `xterm.css`, `addon-fit.js`, `addon-search.js` |

This plugin has no standalone configuration options (no plugin settings schema); connections, folders, and history are stored in the Host data directory.

## Security boundary

- **No secrets in profiles**: passwords / passphrases are stored separately from host information, and credentials live only in the DSH credentials service
- **Host key pinning**: the SHA-256 fingerprint is recorded on first connect; later fingerprint changes reject the connection and write to the error log. There is currently no separate "forget fingerprint" button; after reinstalling a server, delete and recreate the connection
- **Classification depends only on text**: dangerous commands are blocked by `gate.js` rules, and the model cannot exempt itself
- **Output sanitisation**: control sequences are stripped and passwords in command lines are scrubbed before content enters model context or the audit log
- **Audit**: connections and commands are written to `$DSH_HOME/ssh-terminal/audit.log` (0600)
- **Local passwordless setup is initiated by the user**: it runs from the browser, not through Agent tools; the password is never returned to the page
- **This plugin can connect to any reachable host** — limited by your credentials; make sure that is what you want before installing

## Installation

In the client under "Settings → Plugins → Index Sources", add:

```
https://lanxiake.github.io/dsh-vyra-plugins/index.json
```

Then search for "SSH Terminal" and install.

You can also install the package directly: `dsh plugin --profile web add dsh-vyra-ssh-terminal` (or install this directory from the local plugin panel). The first install prompts to confirm installing the dependencies `ssh2` and `ssh-config`.

## Known limitations

- No built-in port forwarding, jump hosts, or SOCKS proxy (use `ssh -L` / `ProxyJump` and similar commands in the terminal)
- No one-click UI to reset the pinned fingerprint after a host key change; delete and recreate the connection
- The terminal frontend is based on xterm (vendored, no network load)
- Local egress binding on Windows depends on the interface name, and some virtual adapters are unsupported; if the VPN is down, the connection only logs a warning without binding and does not fail
- AI "Stop" aborts the model request, but SFTP transfers already running are not interrupted
- Downloads are saved by the browser into the browser download directory (unlike export, which the Host writes to disk)
- Depends on `ssh2` and `ssh-config`, so dependencies must be installed (the first install prompts for confirmation)

## Development

```
src/            Browser-side source (client.js is built by scripts/build.mjs)
test/           Pure Node tests; node test/run.mjs runs them all
scripts/        Build and self-check scripts
index.js        Host-side wiring
routes.js       HTTP endpoints (one exact route per endpoint)
agent.js        Panel AI engine; agent-tools.js implements its tools; gate.js risk classification
```

Self-check scripts (some require Chromium locally):

```sh
node scripts/build.mjs             # Bundle client.js
node scripts/check-build-sync.mjs  # After rebuilding, must match the committed client.js
node scripts/headless-check.mjs    # The bundle loads in a browser and registers its slots
node scripts/render-check.mjs      # Render with real React; catches blank screens
node scripts/render-check-data.mjs # Monitor / AI panels with data
node scripts/check-theme.mjs       # Prevents hard-coded theme colours (black blocks in light theme)
node scripts/check-import-ext.mjs  # Prevents imports with wrong extensions
node test/run.mjs                  # Pure Node tests
```

**After changing UI, always look at it in a real DSH instance** — unit tests all green while the interface is blank has actually happened twice on this plugin (React injection renamed by the bundler, xterm's built-in `#000` background).

### About line endings in client.js

`client.js` is generated by esbuild and CSS is inlined verbatim, so its bytes must depend only on the source. The build script normalises CSS newlines to LF, and the repository root `.gitattributes` marks this file `-text` (no newline conversion).

After changing source or styles, rebuild and **commit client.js together** — otherwise users get the old interface. `check-build-sync.mjs` guards this.

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

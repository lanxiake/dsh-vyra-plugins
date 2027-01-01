# Xianyu Customer Service (physical-first, optional virtual goods)

[简体中文](README.md) · **English**

> **0.12.0:** this plugin is now physical-first: physical items default to manual chat and never enter AI auto-reply or virtual fulfilment; AI is off by default and only available for explicitly marked virtual goods. The Chinese [README.md](README.md) is the authoritative, up-to-date documentation for the new navigation, handoff queue, notification events and netdisk-to-virtual-product mapping. Parts of the English sections below still describe the pre-0.12.0 virtual-focused UI.

> **0.12.1:** hides the login button once authenticated, decodes URL-encoded account nicknames, fixes the squeezed chat sidebar toolbar, stops counting buyer-side/system chats as awaiting replies, clears stale page notices and adds accessible button semantics. It also keeps the newer upstream auth recovery and managed-item rules: auto reply, auto delivery and new-order alerts only handle items managed by this plugin, with card-voucher bindings taking priority.

> **0.12.2:** removes completion badges from product cards (only missing-item warnings remain) and caches product cover/gallery images under `~/.dsh/xianyu-delivery/image-cache/` via signed same-origin URLs, so images are downloaded once and served locally afterwards.

> **0.12.5:** restores the top-level navigation entries for Notifications, Pending Manual Handling and Delivery Log that the 0.12.0 physical-first redesign had removed (their components had been left without an entry point).

A workflow console for Xianyu (Goofish) sellers: manual-first chat, product information, order lookup and an AI handoff queue for physical second-hand goods, with optional virtual-goods auto-delivery. It supports multi-account and login-session management, product configuration / publishing / drafts, Quark and Baidu dual netdisk delivery, AI safety guardrails (manual takeover, intent interception, price floor, reply audit), and a built-in "Xianyu Butler" floating AI assistant (a real DSH session with history restore). No idle device needed: no phone, emulator, or always-on browser.

```sh
dsh plugin --profile web add dsh-vyra-xianyu-delivery
```

## Screenshots

![Xianyu Auto Service screenshot 1](./assets/screenshots/01-customer-service.jpg)

## Dependencies

- **Node.js 24+** (the plugin uses `node:sqlite`)
- **DSH** — this release is verified against DSH `0.4.0-rc.1` (`engines.dsh: ^0.4.0-rc.1`); use the matching historical plugin release on older hosts
- **uv** — the plugin starts its bundled worker via `uv run --with goofish-cli --with portalocker`
- **Browser** — QR login prefers the system Edge and falls back to Playwright's bundled Chromium

## Login

Click "扫码登录" (QR login) at the top of the panel to show a QR code:

- One copy is shown inside the panel
- A browser window also opens at the bottom right (Xianyu has anti-bot checks on headless fingerprints, so a real window is required)

Scan with the Xianyu app and confirm on your phone. The session is written to `~/.goofish-cli/cookies.json`, the browser closes automatically, and the overlay closes after 1 second. The panel header then shows the logged-in account.

**The session is not written to disk immediately after scanning**: after the QR is confirmed, the worker reopens the Xianyu home page, waits for the full site session to settle, and verifies with `loginuser.get` once more — only then is `cookies.json` written, and the `done` event carries `verified: true`. If verification fails, the panel clearly says "已扫码，但登录态还没生效" (QR scanned, but the session is not active yet) instead of pretending login succeeded (from the 2026-12-03 incident: scanned yet still showing "登录已过期").

**Auto-refresh is disabled while scanning**: refresh opens a browser with the old cookie and writes back to the same `cookies.json`; if the old session writes later, it would overwrite the freshly scanned login. `cli.setLoginInFlight()` handles this.

You can also log in from a terminal:

```bash
uvx goofish-cli auth login --qr
uvx goofish-cli auth status --format json
```

`sold-list` / `confirm` are implemented by the plugin's bundled `vendor/worker.py` and do not depend on the upstream CLI version.

## Token Refresh

`_m_h5_tk` is valid for only about ten minutes. **Every time mtop rotates the token, the plugin writes the cookie jar back to `~/.goofish-cli/cookies.json`** — so the new token returned by Xianyu is never lost, and the next command uses the latest one. When a token expires, the command retries once in place with the token just written back, without a browser.

**Before writing back, it checks whether the session on disk is still this login**: session identity in logs is `(unb, cookie2)`. If cookie2 changed, the user has re-scanned — in that case the old process writes nothing; otherwise it would overwrite the new login with an obsolete session (which is what caused "QR login done but still logged out"). The write-back also uses a file-fingerprint CAS, so a scan between read and write makes the write-back fail rather than overwrite.

Only when a retry still cannot help (session-layer invalidation) does it use a browser: Playwright (**headless**) opens the Xianyu home page, clicks "快速进入" for remembered passwordless login, and **verifies with `loginuser.get` again** before writing back; it also compares the unb to avoid switching accounts during refresh.

**It will not pop up a browser repeatedly**, for three reasons:

- **It never tries to refresh when there is no cookie** — otherwise every poll would open a QR login window
- Refresh is headless-only; if headless fails, the cookie is unrecoverable and it does not fall back to a headed window
- After a refresh failure it enters a **15-minute cooldown**, during which it returns an error directly

**"Login expired" is reported only when the session layer is invalid.** A token-layer expiry is normal once every ten minutes and is renewed in place: it is treated as "cannot confirm", and `index.js` re-reads the login state so users never scan a QR code for nothing.

The plugin also calls the worker's `keepalive` every `authKeepaliveSeconds` (default 480 s) to keep the login alive; the keepalive interval must be shorter than the token's ten-minute lifetime.

To re-scan, use "扫码登录" in the panel manually. If passwordless login stops working (cookie cleared), only re-scanning works.

## Multi-account and Logout

- **Automatic archiving after QR login**: on every successful login, the account's cookie and nickname are stored in `~/.goofish-cli/accounts/<unb>.json` (with a `.meta.json`)
- **Account dropdown**: the panel header lists all archived accounts; selecting one switches to it (overwrites `cookies.json`, deletes `im_token.json`, clears caches and cooldowns, disposes in-memory agents, restarts IM monitoring)
- **Logout**: deletes the current `cookies.json`, `cookies.json.lock`, and IM token, stops monitoring, and hides the current account's data (data remains in the DB). **It will not auto-login after logout** — every worker launched by the plugin sets `GOOFISH_NO_CHROME_BOOTSTRAP=1`, disabling goofish-cli's built-in "import login state from the local browser when cookies are missing" behavior. Polling does not try to refresh while logged out.

After logout, the account dropdown still lists archived accounts marked "已保存，选择即登录" (saved; select to log in) — that is a retained quick-login entry, not "still logged in". Selecting it logs in with the archived cookie. Switching accounts clears the panel's chat and remote order caches, then re-fetches for the new account.

**Per-account data isolation**: tables with `account_id` — cards, orders, deliveries, items, skill bindings, chat messages, netdisk sources, drafts, etc. — are isolated by account; after switching you only see the current account's data. Legacy rows written before the upgrade have an empty `account_id` and remain visible as shared history to all accounts.

## Xianyu Butler (Floating AI Assistant)

The "助手" (Assistant) button at the bottom right opens a persistent floating window sharing the same form as "内容决策" and "闲鱼猎手": unified icon, draggable title bar, bottom-right resize, double-click to dock at bottom right, position and size stored in `localStorage` (`dsh.vyra.assist.xianyu.box.v1`). The default size is about 20% larger than early versions, and old 320×360 local records are re-laid out as v2.

Behind the floating window is a **real DSH session**, not a custom chat box:

- The session is created by the host's `sessionController` under the "闲鱼管家" preset (`xianyu-butler`); its title is "闲鱼管家" or "闲鱼管家 · HH:MM" with a time, and it is visible in the left session list
- The preset gives the butler the full `xianyu_*` tool surface (chats, history, orders, cards, publish / drafts / preflight / price updates / delist, delivery, etc.); skills are limited to the three built-in ones: customer service, Quark netdisk, Baidu netdisk
- In a root session with Agent Teams enabled, the root agent can create the butler as a teammate via `subagent` with `agent_preset: "xianyu-butler"`; the preset includes `list_agents` / `send_message` / `wait_agent` communication tools, and the shared task board is injected by team mode
- The butler faces the **seller**, and the opening prompt and capability cards are context only (not rendered as user bubbles); real operations are performed by the model calling tools, and the persona prompt states irreversible actions first
- Message body and input use the host session component directly; model selection, upload, stop, and streaming all come from the host
- The default working directory is `~/.dsh/xianyu-delivery/butler`, so it is not mixed into the seller's project workspace

**Sessions are persisted per logged-in account** in the plugin DB's `settings` (`butler.session.<account>`); the history list is `butler.history`, and the selected model is `butler.model`. After closing the client or restarting DSH, reopening the floating window reconnects to the account's last session; if that session no longer exists in the host, it says so and lets you start a new one from "新建会话" on the right.

Top-right controls of the floating window:

- **History**: lists real DSH sessions related to the butler (preset `xianyu-butler`, titles matching "闲鱼管家" and not scheduled-task sessions, or sessions recorded by the plugin), sorted by last message time, showing current / running / time; click one to switch back and continue in the same session
- **New session**: creates and switches to a new butler session; old sessions are not deleted and remain in history and the left list
- When switching Xianyu accounts, each account uses its own mapping, so account A's butler session is never handed to account B

> Requires host support for `agentPresets` and `sessionController`; if missing, the floating window shows the specific reason instead of pretending to open.

## Single Instance

The plugin allows only one resident IM process (`worker.py serve`). It uses `~/.goofish-cli/serve.pid` + `serve.lock` as a singleton: if a later instance finds an active serve (heartbeat within 30 seconds), it quietly steps aside instead of opening another IM connection.

Multiple serves connected to IM at once are flagged by the platform as abnormal scraping and cause conversation pagination to return `400 flow controled` — the symptom is only a few system-notification chats and all real buyer chats disappearing. The singleton lock prevents this at the root.

If the existing serve dies (heartbeat older than 120 seconds) or is killed, a new instance takes over immediately.

## Configuration

Example `cordis.patch.yml`:

```yaml
- insert:
    - id: xianyu-delivery
      name: 'dsh-vyra-xianyu-delivery'
      config:
        pollSeconds: 60           # order polling (delivery)
        chatPollSeconds: 15       # chat polling (auto-reply); code default is 120
        mode: send_then_confirm   # or confirm_then_send
        blockRefund: true
        blockZeroAmount: true
        sendIntervalMs: 60000
        watchEnabled: false       # sample value; the effective value is DB watch.enabled (on by default)
        ai:
          enabled: true
          mode: dsh               # dsh / api / empty for auto
          agentPreset: ''         # agent id from Agent Manager; empty uses builtin
          provider: ''            # empty uses profile default model
          model: ''
          skillsDir: ''           # defaults to ~/.dsh/skills
          extraSkillDirs: ''      # extra skill dirs, comma/semicolon/newline separated
          cooldownSeconds: 8
          maxRepliesPerChat: 8
```

Common keys and defaults (built-in defaults in `index.js`; YAML overrides them):

| Key | Default | Meaning |
|---|---|---|
| `pollSeconds` | `60` | Order polling interval (seconds) |
| `chatPollSeconds` | `120` | Fallback chat polling interval (seconds). `cordis.patch.yml` sets `15`; the effective value is whatever YAML overrides it to |
| `mode` | `send_then_confirm` | Delivery order, or `confirm_then_send` |
| `blockRefund` | `true` | Do not deliver refunded orders |
| `blockZeroAmount` | `true` | Do not deliver zero-amount orders |
| `sendIntervalMs` | `60000` | Minimum interval between deliveries |
| `authKeepaliveSeconds` | `480` | Login keepalive interval (seconds) |
| `dataFile` | `~/.dsh/xianyu-delivery/data.sqlite` | SQLite data file |
| `cliCommand` | `uv` | Command used to start the worker |
| `multiMessageDelayMs` | `500` | Delay between messages split by `######` in a template |
| `watchEnabled` | — | **This config key has no effect**; the real switch is DB `watch.enabled` (default "on"), changed by the panel's "实时" toggle / `setWatch` RPC |
| `netdisk.provider` | `quark` | Default netdisk; can be `baidu`. Each order prefers the provider specified by its card source |
| `netdisk.timeoutMs` | `60000` | Netdisk CLI timeout (ms) |

`ai` also supports:

| Key | Default | Meaning |
|---|---|---|
| `ai.enabled` | — | Sample is `true`. **In the current code, the reply path only checks whether the runtime environment is ready** (Agent / host llm / direct API); `ai.enabled: false` does not by itself stop replies, and writing `ai.enabled` from the panel returns `applied: false`. See "Known Boundaries and Inconsistencies" |
| `ai.mode` | `''` (auto) | `dsh` uses a DSH Agent; `api` calls an OpenAI-compatible endpoint directly; empty picks an available one automatically |
| `ai.agentPreset` | `''` | DSH preset; panel can override; empty uses the built-in customer-service preset |
| `ai.provider` / `ai.model` | `''` | Model route; a service can set its own `provider:model` |
| `ai.skillsDir` | `~/.dsh/skills` | Additional skill root |
| `ai.extraSkillDirs` | `''` | Extra skill directories; supports `,` `;` newline separators, `~`, and `%ENV%` |
| `ai.cooldownSeconds` | `8` | Per-chat cooldown |
| `ai.maxRepliesPerChat` | `8` | Max consecutive replies per chat |
| `ai.useDshWorkspace` | `false` | Only when `true` does it register the "闲鱼客服" DSH workspace and attach customer-service sessions to it; by default no workspace is created |
| `ai.baseUrl` / `ai.apiKey` / `ai.model` | — | The three pieces for direct OpenAI-compatible access (`api` mode or last fallback) |
| `ai.temperature` | `0.6` | Sampling temperature |
| `ai.maxTokens` | `600` (direct fallback `300`) | Max generation tokens |
| `ai.timeoutMs` | `45000` | Direct API timeout (ms); DSH Agent side is 90 seconds |
| `ai.maxReplyChars` | `300` | Reply character cap; longer replies are truncated with an ellipsis |
| `ai.handoffKeywords` | built-in keywords | Handoff keywords; panel can override |
| `ai.askOwnerPolicy` | `ask` | `ask` = DM the seller + create a pending task; `log` = log only |
| `ai.askOwnerHoldingReply` | `true` | Whether to send the fixed holding line "我确认一下再答复你，稍等" on handoff / price-floor breach |

## Cards (Content Auto-delivered)

A card is **the content sent to the buyer**, bound per product. Three modes:

| Mode | Description | Best for |
|---|---|---|
| `pool` | Multiple stock entries, one consumed per order; entries can be separated by a line containing only `---`, and the panel's "one per line" option converts to `\n---\n` | One-time codes |
| `reuse` | The same link is sent repeatedly without consuming | Fixed netdisk share links |
| `generate` | Calls the netdisk CLI to create a fresh link per order (Quark or Baidu, depending on the product's source config) | 7-day / single-use shares |

The Cards tab shows **total / used / remaining** for each mode (generate shows "on demand").

- Buyer places an order → the plugin picks the product's card → formats it with the template → sends → confirms delivery
- A product (+spec) can match only one enabled card; zero or multiple cards refuse delivery (`no_card` / `ambiguous_card`)
- Multi-spec support (exact order-spec match, otherwise the generic card)
- Generate failures are explicitly recorded as `blocked` + `generate_failed:<reason>` and go to Pending; it never pretends the content was sent
- Without a card, orders still show on the Orders tab, but auto-delivery skips them (`blocked` / `no_card`)

Each card row has "编辑 / 停用 / 删除" (edit / disable / delete): edit loads the form, disable stops auto-delivery for that product, delete removes it. `updateCard` can change name, content, template, spec, enabled state, mode, etc.

**Netdisk product example** (avoid sensitive words like "网盘" or "微信" in the content):

```
链接：https://pan.quark.cn/s/1cc79adb8f0e?pwd=xfrJ
提取码：xfrJ
有效期 7 天，过期联系我补。
```

Separate multiple stock entries like this:

```
链接：https://pan.quark.cn/s/aaaa?pwd=1111
提取码：1111
---
链接：https://pan.quark.cn/s/bbbb?pwd=2222
提取码：2222
```

Via the panel RPC or directly:

```bash
curl -X POST http://127.0.0.1:<port>/api/xianyu-delivery/rpc \
  -H 'content-type: application/json' \
  -d '{"op":"addCard","itemId":"<xianyu item ID>","name":"codes","type":"data","mode":"reuse","content":"CARD-A\n---\nCARD-B"}'
```

Optional parameters:

| Parameter | Meaning |
|---|---|
| `specName` / `specValue` | Exact spec match for multi-spec products; omit for the product's generic card |
| `template` | Send template supporting `{card}` `{order_no}` `{item_id}` `{buyer_nick}` `{spec}` `{quantity}` |
| `mode` | `pool` / `reuse` / `generate`; the `addCard` RPC defaults to `pool`, quick setup in the panel defaults to `reuse`, and the example sets `reuse` explicitly |

`######` in the template is split into multiple messages (each separated by `multiMessageDelayMs`, default 500ms).

Separate card entries with a **line containing only `---`**; an entry can span multiple lines (netdisk link + passcode):

```text
链接：https://pan.quark.cn/s/xxxxxxxx?pwd=abcd
提取码：abcd
有效期 7 天，过期联系我补。
---
链接：https://pan.quark.cn/s/yyyyyyyy?pwd=efgh
提取码：efgh
有效期 7 天，过期联系我补。
```

Card sources `card_sources` are unique by `(item_id, spec_value, provider, account_id)`; `setCardSource` really resolves the netdisk path before saving (reusing the fid for the same path) and backfills generate cards. Code-only products use the `code` validation mode and are not affected by netdisk link rules.

## Order States

| State | Meaning |
|---|---|
| `completed` | Card sent, platform confirmed delivery |
| `sent` | Card sent, confirmation API not yet successful |
| `confirm_failed` | Card sent, confirmation failed; retried on a timer |
| `send_failed` | Card consumed but sending failed; manual resend needed |
| `partial` | Only part of a multi-quantity order was delivered (not enough cards or failure midway); manual resend of the remainder needed |
| `blocked` | Not delivered: no card / cards exhausted / sensitive word / refund / zero amount / invalid content / netdisk generation failed / service auto-delivery disabled, etc. |
| `closed` / `done` | Closed / completed state of a platform-synced order; no plugin delivery needed |
| `pending` | Platform paid, waiting for plugin delivery |

## Receiving Messages and Auto-reply

The plugin keeps a resident `worker.py serve` process: **one IM connection** handles push events, history fetching, and sending.

```
serve process ── push events ──▶ handleImEvent ──▶ delivery / hand to Agent
              ── chats / history / send (same connection, no new process)
```

This solves two things:

- **No more kicking each other off**: previously every `send`/`history` opened a new connection and kicked the resident listener offline; now all share one
- **Fast**: previously each command started a Python process via `uv run` (1–2 s); now an in-process round trip takes about 100–600 ms

For each received message: if history has a new order number → deliver; if the latest **text** buyer message exists → hand it to the customer-service agent (order cards carry no text, so it finds the actual question earlier).

Fallback polling remains (default 120 s; sample config uses 15 s) to catch restarts and missed events.

The panel's "实时" toggle only controls whether push events are processed; the channel itself always remains. The actual switch value lives in DB `watch.enabled` (on by default).

**Chat product context**: the conversation itself carries `itemId` (from conversation extensions), so a buyer entering from the chat list can still locate the product; order and product cards are fallbacks. Before replying, `pickVerifiedItemId` verifies that the candidate product belongs to that buyer, to avoid answering with the wrong product.

### Chat List and Flow Control

The chat list comes from an IM pagination endpoint (`/r/Conversation/listNewestPagination`). Xianyu is very sensitive to flow control and returns `400 flow controled`; then only the mtop HTTP fallback remains — and that contains **only system-notification chats** (notifications / Xianyu picks / transaction messages…), not real buyers.

So the plugin does several things:

- **Never treats a partial list as complete**: the HTTP fallback is marked `partial`, `chats.fullSyncAt` is not set for it, and real buyers are recovered on the next attempt
- **A message implies a chat**: when a buyer speaks, `handleConversation` writes chat metadata (nickname, last message, time) to `chat_meta`, so the panel can show it even if the chat list cannot fetch it
- **Open a chat to backfill**: when fewer than 20 messages are cached, it pulls the latest 300 from IM, so it never stops at "only a few"; the list always shows the **most recent** n messages, not the oldest n
- **Flow control on send**: `400 flow controled` triggers exponential backoff (5→10→20→30 minutes) and retries after cooldown

### Display Names in Chat List

Names are chosen in this order and are **never an ID like "买家 1500"**:

1. **Trusted nickname** — the peer's `send_user_name` from messages (text messages first, then hint type 14, then order/review cards), or the nickname from IM `user.query`
2. **System chat type name** — interaction messages / popular events / review messages / transaction messages / notification messages. These are not humans (peer ids are pseudo ids like `9`, `69`, `1500`), and showing the ID would only confuse
3. **Official account's own name** — like "闲鱼无忧卖" or "AI搜索", as in the Xianyu app
4. Unknown: show "闲鱼买家"

Several traps are handled:

- **No category names as nicknames**: the platform puts categories into chat extensions (`squadName_<peer>`), which once made many buyers appear as "软件/网站开发". This field is **no longer used as a nickname**
- **No product titles as nicknames**: `reminderTitle` is sometimes the product title; if it equals `item_title`, it is discarded
- **Dirty names self-heal**: existing system text / category names in the DB are cleared instead of being kept forever
- **Missing names are backfilled**: `enrichChatNicks` calls `user.query` once for real buyer chats without a trusted name (at most once per chat per 30 minutes, serialized with an 800ms gap to avoid risk control) and stores the result; a round also runs right after login
- **Avatar requests backfill names too**: the panel already calls `user.query` for the first few chats' avatars, and stores `nick` in `chat_meta` along the way

## Customer Service Configuration and AI Replies

A customer service is a plugin entity, **globally shared** (all accounts), and one service can cover multiple products:

| Field | Meaning |
|---|---|
| Name | Prefix used in DSH session titles |
| System prompt | Empty uses the built-in customer-service template |
| Skills | Product information lives in skills and is injected in full when replying |
| Model | Empty uses profile default; `provider:model` accepted |
| Auto-delivery | When off, orders for this product are not auto-delivered (`service_auto_deliver_off`) |
| Delivery template | Optional; supports `{card}` `{order_no}` `{item_id}` `{buyer_nick}` `{spec}` `{quantity}` |
| Tools | Customer service can keep only read-only `xianyu_*` tools and additionally gets `send_buyer_reply` / `ask_owner_for_help`; write tools (delivery, price change, publishing, etc.) are dropped with a red notice in the UI |
| Enabled | Disabled services are not picked as the fallback service |

Flow:

1. Create/edit a service on the "客服" tab
2. On the Products page, bind a service to the product, set the item AI toggle, price floor, max discount, item info, skills/preset
3. Buyer sends a text message → find the product's bound service (fallback to the first enabled service if unbound) → skills + recent history + product context → generate → safety checks → send

**Customer-service sessions**: a chat maps to a fixed session ID `xianyu-<cid>`, titled `【服务名】买家昵称 · 商品` (product title max 18 chars or "商品尾6位"). By default the plugin **no longer registers** the "闲鱼客服" DSH workspace; transcripts are viewed in the plugin's "客服 → 对话记录" (Service → Conversation log). Old deployments can set `ai.useDshWorkspace: true` to restore attachment.

**Skills and tools**: the service prompt and skill bodies are written into the Agent's **system prompt sections** (`systemPrompt.section`) so they persist across continuations; allowed tools are truly restricted with `tools.restrict({ allow })`.

Configuration (`cordis.patch.yml`):

```yaml
ai:
  enabled: true
  mode: dsh            # dsh = DSH agent; api = direct OpenAI-compatible endpoint
  agentPreset: ''      # agent id from Agent Manager; empty uses default
  provider: ''         # empty uses profile default model
  model: ''
  skillsDir: ''        # default ~/.dsh/skills
  extraSkillDirs: ''   # extra skill directories, comma/semicolon/newline separated (see below)
  cooldownSeconds: 8
  maxRepliesPerChat: 8
```

Skill scan paths: `skillsDir` (default `~/.dsh/skills`), `~/.dsh/market/skills`, `~/.agents/skills`, `~/.claude/skills`, directories in `extraSkillDirs`, and the plugin's bundled `builtin-skills/`.

**`extraSkillDirs`** scans skills scattered across project repos without copying them into `~/.dsh/skills`:

```yaml
  extraSkillDirs: 'D:\work\my-skills, ~/notes/skills; %USERPROFILE%\shared\skills'
```

- Separators: comma, semicolon, or newline; empty items are ignored
- Supports `~` (home directory) and `%ENV%` (Windows environment variables)
- The skill list on the "客服" tab uses **the same directories as the Agent** — so a skill in an added directory is readable once checked

### Built-in Skills

The plugin ships three skills, checked by default for a new service:

| Skill | Content |
|---|---|
| `xianyu-customer-service` | Full customer-service flow and rules: look up before answering, delivery, negotiation, prohibitions, FAQs |
| `baidu-drive` | Baidu netdisk upload/share; **contains no accounts or tokens**; users install the CLI and log in themselves |
| `quarkclouddrive` | Quark netdisk upload/share; likewise no accounts or tokens |

Netdisk skills only document operations and authentication steps; actual credentials are configured by the user in the local CLI.

Defaults for a new service (editable):

- System prompt: an editable customer-service configuration template (product info, FAQs, rules)
- Delivery template: `{card}` + expiry note
- Skills: the three above
- Tools: all `xianyu_*` tools are selectable by default, but at runtime only read-only tools + the service-specific reply/help tools remain
- Model: dropdown listing configured provider/models in DSH; empty uses profile default

**Sending images**: writing `![](image URL)` in a reply makes the plugin split the message into "text → image → text". The image must be a publicly reachable URL (e.g. product images returned by `xianyu_get_item`); local screenshots need to be uploaded somewhere accessible first.

**Reply structure**: the service prompt is layered into the Agent system prompt — role → rules → current product (title/ID) → skill bodies, with the price floor hint included.

### AI Safety Guardrails

- **Manual takeover**: when the seller personally messages a buyer on Xianyu, that chat enters a 30-minute takeover window (`MANUAL_WINDOW_MS`) during which AI stays silent; further seller messages extend it; it can be released manually on the Chat tab (`manualControl` / `releaseManual`).
- **Intent interception (before the model)**: `classifyBeforeAi` uses rules to intercept refunds, complaints, rights protection, lawyers, prompt extraction, etc.; on a hit it skips the AI, creates a pending task, notifies the seller, and sends a fixed holding line "我确认一下再答复你，稍等" when the channel is available. `askOwnerPolicy` defaults to `ask`; `log` only logs without bothering the seller. Repeated asks in the same chat are throttled for 10 minutes.
- **Price floor (after the model)**: a product can set a price floor and max discount in cents (requires `maxDiscount < minPrice`). The generated reply is checked by `checkPriceFloor`; a breach blocks sending, asks the seller, sends the holding line, and records `blocked` in the reply audit. The prompt and `xianyu_get_item` also carry the floor.
- **Reply audit**: every reply is recorded in `reply_log` with state `pending` / `sent` / `failed` / `silent` / `ask_owner` / `blocked`; the Chat tab shows the last 6, and `replyLog` / `replyLogStats` expose stats.
- **Manual test**: "测试" on a service card uses `aiDryRun` to skip cooldown and include product context; it is shown only to the seller and never sent to the buyer.
- **Daily self-check**: first run about 5 minutes after startup, then every 24 hours (`shouldSelfCheck`); failure reasons appear in the "开始使用" checklist and trigger a `selfcheck_failed` notification.

Notes: messages sent by yourself are ignored; messages within 3 seconds in the same chat are merged; reply failures are logged only and never faked as success.

### Reply Actions and Diagnostics

The "最近消息处理" (recent message handling) area at the bottom of the Chat tab explains why a reply was skipped or failed:

| Action | Meaning |
|---|---|
| `replied` | Generated and sent |
| `no-reply:manual` | Inside a seller takeover window; AI stays silent |
| `no-reply:ask_owner` | Rule handoff or AI request for help; handed to the seller (`ask` policy) |
| `no-reply:ask_owner-log` | AI requested help, but policy is `log`; logged only |
| `no-reply:silent` | Model decided not to reply this turn |
| `no-reply:no-item-context` | Chat has no product context (buyer must start from the product page) |
| `no-reply:agent-unavailable` | DSH Agent / host llm / API all unavailable |
| `no-reply:no-service` | No enabled customer service |
| `no-reply:cooldown` / `no-reply:max-replies` | Cooldown or reply-count limit hit |
| `no-reply:no-reply-channel` | Neither host llm nor direct API produced a reply |
| `no-reply:empty-reply` / `no-reply:agent-empty` | Agent produced no reply and fallbacks also failed |
| `no-reply:<other error>` | Specific API/model error |
| `blocked:price-floor` | Reply breached the price floor and was blocked |
| `send-failed:<reason>` | Generated but sending failed (Xianyu API error/rate limit) |
| `hint:new_msg` | Received a "new message" notification, but the latest history item is not buyer text |
| `hint:card` | Received a card/system hint; history has neither an order number nor a buyer question |

Xianyu pushes often send only a "new message" notification (`new_msg`, no body). The plugin pulls chat history on such notifications: a new order number triggers delivery, and a latest buyer text is handed to the service — so it does not depend on the push body.

**Auto-reply only supports chats started from the product page**: the buyer must click "联系卖家" (contact seller) on the product page to trigger auto-reply. Chats started directly from the chat list have no product context, and Xianyu's IM protocol does not allow establishing a new chat for them (the diagnostic shows `no-reply:no-item-context`). For virtual goods, buyers start from the product page, so this does not affect normal use.

### AI Channels and Fallbacks

- `ai.mode = dsh`: prefer the DSH Agent; if the Agent produces no reply, fall back to the host `llm` service, then to a direct OpenAI-compatible endpoint (requires `baseUrl/apiKey/model`).
- `ai.mode = api`: only the direct OpenAI-compatible endpoint.
- Empty `ai.mode`: automatically chosen based on environment availability.
- A product/service can specify a model as `provider:model`; a removed model is validated and falls back to the default.
- Every reply is written to `reply_log`, and the Chat tab displays recent handling results to make "why no reply" diagnosable.

## Agent Tools

The plugin registers Xianyu capabilities as tools callable by the main Agent (18 total):

| Category | Tools |
|---|---|
| Read | `xianyu_list_chats` `xianyu_read_history` `xianyu_list_items` `xianyu_get_item` (includes price floor) `xianyu_list_orders` `xianyu_order_detail` `xianyu_list_cards` `xianyu_list_netdisk_sources` |
| Write | `xianyu_send_message` `xianyu_deliver` `xianyu_add_card` `xianyu_save_service` `xianyu_bind_item` `xianyu_publish_item` `xianyu_draft_item` `xianyu_preflight_draft` `xianyu_update_item_config` `xianyu_netdisk_link` |
| Config / publish | As above |

**Customer-service tool policy** (`lib/tool-policy.js`): `resolveCsTools` allows only read-only tools (8) + `send_buyer_reply` + `ask_owner_for_help`; any write tool or unknown tool is dropped and reported in red in the panel; an empty selection defaults to all read-only tools. A customer-service agent cannot deliver, change prices, or publish products.

Configuration tools let you initialize in one DSH sentence, e.g.:

> Create a service called "Netdisk service", prompt is ..., skills quarkclouddrive; bind item 1095350203107 to it; use this Quark link as the card, reuse mode.

The model calls `xianyu_save_service` → `xianyu_list_cards` (to get the id) → `xianyu_bind_item` → `xianyu_add_card` (remember `mode: "reuse"`).

Write operations act on the real account (real send/delivery/publish), as stated in the tool descriptions.

## Panel

The plugin adds a "闲鱼客服" entry to the sidebar. The panel header shows the logged-in account, account dropdown, status summary, and `实时 开/关`; buttons are "开始使用" (Get started), "导入导出" (Import/Export), "扫码登录" (QR login), "退出" (Logout, when logged in), and "立即处理一轮" (Run one poll now). The main area has 9 tabs and auto-refreshes every 5 seconds:

- **聊天 (Chat)** — chat list (avatar, nickname, unread, time) + transcript, with direct reply; renders text, system hints, images, and cards; shows the last 6 AI audits and the manual-takeover state / release AI control
- **订单 (Orders)** — real Xianyu orders sorted by time; click a row for order details (state, product, amount, buyer, time)
- **卡券 (Cards)** — pick a product, paste card content (netdisk link + passcode), separate entries with a line containing `---`; supports `pool` / `reuse` / `generate`, edit / disable / delete
- **商品 (Products)** — merged view of platform listings, local config, and drafts; filters All / On sale / At risk / Delisted / Drafts / Publish failed, search, sync platform, publish new product; cards show health "配置齐全 / 缺 N 项" and orphan tag "平台上已找不到"; click a card to open **product details** (below)
- **客服 (Services)** — create / edit / delete services, pick skills, set auto-delivery and delivery template, test AI replies, view conversation log
- **网盘 (Netdisk)** — Quark / Baidu dual netdisk auth, product delivery path and link-strategy config, config-time "test generate"
- **通知 (Notifications)** — choose a bound dsh-im bot target, pick events, send a test, see undelivered count
- **待人工 (Pending)** — failed deliveries / blocked content / exhausted cards / price-floor blocks land here; retry available
- **发货记录 (Deliveries)** — **only messages sent by the plugin's auto-delivery**; messages you send manually in the Xianyu app are not included

"开始使用" in the header opens the readiness checklist with 6 items:

1. Login state
2. Service configuration
3. Product bound to a service
4. Card configured for a product
5. Message channel (`自动回复已开启 / 只在轮询`, `AI 客服可用 / 不可用`)
6. AI self-check result (first run ~5 minutes after startup, then every 24 hours; failures show the reason)

Below it, "一键配置一个商品" (one-click configure a product) lets you select a product and paste a link/content; it creates or reuses an enabled service (default "闲鱼客服", skill `xianyu-customer-service`), binds the product, and creates or updates a card (default `reuse`).

"导入导出" in the header opens the migration page; "立即处理一轮" triggers a poll manually.

### Product Details

Product details have four sections:

1. **Platform data**: read-only images and full description; real description edits; price edits allowed only when platform `statusCode === '0'`; "擦亮" (`itemPolish`), delist (with confirmation, `itemDelist`), and publish history
2. **Local config**: bind a service (including "不绑定（不自动回复）"), per-item AI toggle, price floor (cents), max discount (cents), product info; saved via `updateItem` (optimistic lock with `expectVersion`, conflicts are reported), validating `maxDiscount < minPrice`; skills/preset use a separate Agent config dialog
3. **Health check**: card, service, price floor, optional netdisk source
4. **Publish records**

### Publishing and Drafts

- The "发布新商品" (Publish new product) dialog takes title, description, images (1–9 png/jpg/webp; dataURLs saved under `~/.dsh/xianyu-delivery/uploads`, each ≤12MB), price / original price, delivery mode (无需邮寄 / 包邮 / 一口价 / 按距离计费 / 运费模板), and optional category recommendation (`categoryRecommend`, title only)
- The form autosaves a draft (800ms debounce) and can restore by draft id; draft states are `draft` / `publishing` / `submitted` / `failed` / `unknown` / `archived`
- Publishing must pass `preflightDraft`:
  - Title empty / too long (platform limit, fallback 30)
  - Description empty / too long (1500 for publish, 5000 for edit)
  - Images missing / too many / bad extension / empty
  - Price empty or invalid; original price ≥ current price (except the negotiable 0 price case)
  - Category unresolved (never silently falls back)
  - "一口价" requires postage 0–1000
  - Non-fish-shop (`isFishShop === false`) does not support shipping templates
  - Invalid GPS lat/lng
  - Platform capability unknown
  - Warnings: missing price floor / service / card require confirming "仍然发布" (publish anyway)
- After passing preflight, `draftPublish` claims the draft via CAS and then publishes; an unknown result is marked `unknown` and **requires manual `draftResolve`, never auto-retried**; a submitted draft cannot be deleted (`draftDelete`) and can be archived (`draftArchive`)
- Image save / preview accept only image extensions and ≤12MB; note that `imagePreview` can read any local image path while logged in

## Import/Export (Moving Machines)

The "导入导出" page packs the current account's business configuration into one JSON file (`kind: 'xianyu-delivery-config'`, version 1) to import on another machine. It saves the hassle of reconfiguring after moving servers or reinstalling.

**Exported content**: current account's services, cards, netdisk sources (item / spec / provider / path / strategy / expire days), items (item ID, title, service binding, knowledge, skills, AI toggle, netdisk path / provider **but not price floor / max discount**), and the last 100000 delivery records (content / state).

**Not included**: login state (cookies cannot be decrypted cross-machine), chat history, drafts, share ledger, order snapshots — those are local/account-specific and would only pollute the target. Export is refused when logged out.

**Import** lands under the currently logged-in account:

- **Merge** (default): reuse services by name; upsert netdisk sources by `(item, spec, provider)`; merge items and remap `service_id` by service name; dedupe cards by `(item, spec, name)`; dedupe deliveries by `(order no, seq, content)`; repeated imports do not inflate
- **Replace**: clear the current account's cards and netdisk sources first, then write

Services are remapped by **name** to the target machine's `service_id`. Before importing, the panel shows counts for each category from the file and waits for confirmation.

## Netdisk Delivery (Generate Cards)

Supports two providers: **Quark** and **Baidu** (`lib/netdisk/index.js`):

- **Quark**: uses the official Skill's `scripts/quark-drive.cjs`; paste an auth code (like `CAC-…`) on the Netdisk tab and it self-checks immediately. The CLI is searched in `~/.agents/skills`, `~/.dsh/market/skills`, `~/.dsh/skills`, `~/.claude/skills`, `DSH_HOME`, legacy `~/.quarkcd`, `~/.quarkclouddrive`, `<workspace>/.quark-install`, and `quark-skill/pkg`.
- **Baidu**: uses the official `bdpan` CLI (default `%LOCALAPPDATA%\bdpan\bdpan.exe` or `PATH`), browser auth (`--auth-confirmed`), and only handles paths under `/apps/bdpan/`; Baidu sharing is a paid API and errors are surfaced truthfully if not enabled.

The Netdisk tab does three things:

1. **Auth**: paste a Quark auth code / use browser auth for Baidu; self-check immediately after saving.
2. **Configure paths**: pick product (+ optional spec), provider, and a netdisk path like `开源项目资源/产品/wechat/weflow.zip`. Before saving it **actually resolves the path once**; if not found it refuses to save; the same path reuses the fid; link strategy `reuse` (default) or `fresh`, plus expiry days. A product can have both Quark and Baidu sources at once.
3. **Test generate**: generate a real link for the current path / provider and show it only to you — **never sent to the buyer**. Switching provider only affects the view / config and does not remove the other provider's sources; `setCardSource` backfills generate cards; `deleteCardSource` deletes by item / spec / provider.

Delivery order is deterministic and does not go through an LLM:

```
item+spec → choose provider (source-specified first, default Quark) → netdisk path → walk directories to resolve fid → create/reuse share → actually verify access → content gate → send → confirm delivery
```

- **Default link strategy is "reuse link"**: the same item+spec+provider reuses an unexpired, verified share; if less than 2 days remain, a new one is created. `fresh` creates a new share per order.
- **Content gate** (`lib/validate.js`) blocks: placeholder text (`待生成` / `暂无法` / `提取码：无` / `稍后补发`…), vendor ads (`SVIP` / `去升级` / `uptoken`), missing passcode, expiry mismatching config. Code-only cards use the `code` mode and are not affected by link rules.
- Any failure: **no send, no delivery confirmation, no completion**; the order goes to Pending and notifies you; failed generated text is never sent out.
- The AI prompt also states: when both are configured, default to Quark; use Baidu when the buyer explicitly asks for Baidu.

## Notifications

The "通知" tab lets you choose a **bound bot + delivery target** from dsh-im and save; it supports adding / toggling / deleting rules, sending a test, and shows history.

Events enabled by default (`lib/notify.js`): `generate_failed`, `invalid_content`, `verify_failed`, `send_failed`, `card_exhausted`, `login_expired`, `pending_new`, `ask_owner`, `channel_unstable`, `selfcheck_failed` (plus `test`). Disabled by default: `daily_digest`.

- The same event type is **coalesced into one message within 10 minutes**; `ask_owner` is throttled per `ask_owner:<cid>`; notification bodies contain no shipping address or phone number
- When dsh-im is unavailable or no target is configured, events are not silently dropped: they are recorded as "undelivered", and the page header shows the undelivered count
- **If the bot has no delivery target yet**, the page says "还差目标配置" (target config missing); follow the prompt to create one under "设置 → IM机器人"

## Data

Everything is under `~/.dsh/xianyu-delivery/data.sqlite`:

| Table | Content |
|---|---|
| `orders` / `deliveries` / `cards` / `items` / `customer_services` | Core business tables (migrations only add columns, no data loss) |
| `settings` | Plugin settings, butler session mapping, etc. |
| `chat_messages` | Chat message mirror, kept 30 days, replayable after restart |
| `handled_events` | Processed messages/orders replacing the in-memory dedupe map, kept 30 days |
| `chat_state` | Per-chat watermark and last processed order |
| `chat_meta` | Chat metadata (nickname, product, last message, time, unread) |
| `chat_control` | Manual takeover window state |
| `reply_log` | AI reply audit (state, question, answer, error, duration) |
| `pending_tasks` | Pending queue |
| `share_ledger` | Share-link ledger per generation (path, fid, URL, expiry, verification result) |
| `card_sources` | Item (+spec) → netdisk provider / path / strategy / expiry |
| `order_detail_cache` | Order detail cache |
| `im_channels` / `notify_events` | Notification endpoints and log (log kept 90 days) |
| `item_drafts` | Product publish drafts and states |
| `item_detail_cache` | Product detail cache |

Process-side runtime files (under `~/.goofish-cli/`):

| File | Purpose |
|---|---|
| `cookies.json` / `cookies.json.lock` | Current active session (deleted on logout) |
| `accounts/<unb>.json` / `.meta.json` | Archived accounts, retained after logout for quick login |
| `im_token.json` | IM access token, cleared on account switch / logout |
| `serve.pid` / `serve.lock` | Serve singleton lock (pid + heartbeat timestamp) |
| `refresh-state*.json` | Auto-refresh failure time and reason for the 15-minute cooldown |

Uploaded product images are stored under `~/.dsh/xianyu-delivery/uploads`.

## Debugging and Self-checks

**Inspect plugin status without opening the panel** (auto-detects DSH's local port):

```bash
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs status
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs events
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs chats
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs tick
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs cards
node plugins/vyra-xianyu-delivery/scripts/dev-probe.mjs settings
```

**Offline self-checks** (no DSH needed):

```bash
node --test "test/*.test.mjs"     # 62 test files: gate / DB / netdisk adapters / link strategy / delivery / notifications / drafts & publishing / import-export / AI safety, etc.
node test/self-check.mjs          # delivery state machine: idempotency, card consumption, circuit breaker, multi-spec, templates
node test/conversation-check.mjs  # history parsing: order cards, self messages, messages before startup
node test/client-check.mjs        # client components
node test/render-smoke.mjs        # 18 UI scenario renders
node test/boot-check.mjs          # apply the plugin with a fake ctx and exercise RPC (including export→import round trip)
node test/im-check.mjs            # resident IM channel: connection reuse, round-trip latency
```

`test/render-smoke.mjs` covers 18 scenario keys: `start`, `orders`, `chat`, `cards`, `items`, `services`, `bind-dialog`, `items+agent-dialog`, `order-detail`, `item-detail`, `product-dialog`, `publish-dialog`, `deliveries`, `login`, `netdisk`, `notify`, `pending`, `migrate`.

`test/cookie-guard.test.mjs` and `test/login-flow.test.mjs` focus on the login chain (require `uv`): an old session must not overwrite a new login, token rotation for the same login must be persisted, logout must not be "revived" by background processes, QR login must wait for the site to settle and verify, and a token-layer expiry must not count as "login expired".

Updated coverage includes: drafts / preflight / publishing, product config, dual netdisk, manual takeover / intent interception / price floor / reply audit, chat control, etc.

## Known Boundaries and Inconsistencies

- **Node.js 24+**: relies on the built-in `node:sqlite`.
- Uses unofficial Xianyu interfaces; account restrictions are possible (see "Risk" below).
- **The `ai.enabled` switch is not currently a hard gate**: comments and panel hints treat `ai.enabled` in `cordis.patch.yml` as the switch, but `isEnabled()` in `lib/ai.js` only checks runtime availability and never reads `ai.enabled`; writing `ai.enabled` from the panel also returns `applied: false`. To actually stop auto-replies today, remove the enabled service / unbind products / use the manual-takeover window; changing only this key does not work.
- **The per-item AI toggle (`items.ai_enabled`) is currently only stored and displayed**; the reply path does not read it.
- A service's `enabled` field is used when picking a fallback service; a service already bound to a product is still returned by `getService` and used for replies even if disabled.
- The `cordis.patch.yml` sample sets `chatPollSeconds: 15` while the code default is 120; `watchEnabled: false` in config has no effect, and the real value is DB `watch.enabled` (on by default).
- The card edit UI labels `generate` mode as "夸克网盘 · 自动生成", but the actual generate provider comes from `card_sources` / the default provider, and Baidu is also supported.
- Some Netdisk page copy still says "默认发夸克，买家要百度时再发百度"; in reality the source-specified provider wins, falling back to `netdisk.provider` (default Quark).
- The import/export JSON omits `min_price` / `max_discount`, so price floor and max discount must be re-entered after moving machines.
- `imagePreview` can read any local image path while logged in; keep this to local use.

## Risk

Uses unofficial interfaces and violates Xianyu's user agreement; accounts may be restricted or banned. Use a secondary account and judge platform-rule changes yourself. The plugin does not bypass sliders/captchas, forge device fingerprints, or operate account matrices.

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)

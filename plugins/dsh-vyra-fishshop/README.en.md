# Super Fishshop (dsh-vyra-fishshop)

[简体中文](README.md) · **English**

Exposes the Fishshop (鱼小铺) seller backend (seller.goofish.com) — product editing, SKUs, polishing, taking items offline, and category recommendation — together with the customer-service plugin's operations database, to the AI: **actionable and analyzable**.

It depends on `dsh-vyra-xianyu-delivery` (the Xianyu customer-service plugin): this plugin directly reuses its `vendor/worker.py` (login state, mtop signing and `_m_h5_tk` keep-alive have a single source of truth), without copying it or starting a separate login. The worker is looked up by relative path at the sibling directory `plugins/vyra-xianyu-delivery/vendor/worker.py`, so this plugin must be installed alongside the customer-service plugin in that directory layout.

## Installation

**DSH Web (default)**

```sh
dsh plugin --profile web add dsh-vyra-fishshop
```

**DSH Desktop**

```sh
dsh plugin --profile desktop add dsh-vyra-fishshop
```

**From this repository's source**

```sh
git clone https://github.com/lanxiake/dsh-vyra-plugins.git
dsh plugin --profile web add ./dsh-vyra-plugins/plugins/dsh-vyra-fishshop
```

Update / remove:

```sh
dsh plugin --profile web update dsh-vyra-fishshop
dsh plugin --profile web remove dsh-vyra-fishshop
```

Restart DSH after installing. Prerequisites:

- **Node.js ≥ 24.9.0** (`engines` in `package.json`). The local operations database prefers the built-in `node:sqlite`; without it, access falls back to the system's `python` (`sqlite3`).
- **`uv`** (or point `cliCommand` at an equivalent command): each platform call runs `uv run --with goofish-cli --with portalocker python <worker.py> <op> <json>`.
- **The `dsh-vyra-xianyu-delivery` plugin** installed and enabled, with its worker at `plugins/vyra-xianyu-delivery/vendor/worker.py` in the sibling directory; it owns the login state and cookies, and this plugin does not log in separately.
- `python` on the system PATH (needed only for the `lib/data.js` fallback when Node lacks `node:sqlite`).

## Configuration

The `fishshop` row in `cordis.patch.yml`:

```yaml
fishshop:
  readOnly: false          # true = all write tools refuse; the AI can only propose plans
  confirmWrites: false      # reserved: read into config, no confirmation flow implemented
  dataFile: ''              # operations database path; default ~/.dsh/xianyu-delivery/data.sqlite
  cliCommand: uv            # command used to run the worker; absolute paths work (supported by index.js, not listed in the default config row)
```

| Key | Default | Description |
|---|---|---|
| `readOnly` | `false` | When `true`, the five write tools (`fishshop_item_update`, `fishshop_sku_update`, `fishshop_item_polish`, `fishshop_item_offline`, `fishshop_item_delete`) refuse immediately and tell the caller to turn off read-only mode; read tools and data tools are unaffected |
| `confirmWrites` | `false` | Reserved field: `index.js` merges it into config, but no tool reads it today; writes do not prompt for confirmation or create a pending proposal |
| `dataFile` | `''` (meaning `~/.dsh/xianyu-delivery/data.sqlite`) | Path to the operations database (the local SQLite database of the Xianyu customer-service plugin); accessed read-only |
| `cliCommand` | `'uv'` | Executable used to invoke the worker; the default config row does not list it, but `index.js` accepts it |

## Tools

Every tool returns `{ ok: true, data }` or `{ ok: false, data: { error } }`, rendered as pretty-printed JSON text; failures do not throw to the Agent call layer.

| Tool | Type | Arguments | Description |
|---|---|---|---|
| `fishshop_account` | read-only | none | Detects the account mode (`fishshop` Fishshop / `personal` personal), SKU support, commission rates and violation info; call this first before any platform operation |
| `fishshop_item_detail` | read-only | `itemId` | Product edit snapshot (full fields: title, price, description, images, specs, stock, category, etc.); Fishshop accounts use the backend chain and personal sellers use the personal edition. Always take a snapshot before changing a product |
| `fishshop_item_update` | **write** | `itemId`, `patch` | Updates an item on sale: `patch` supports `price`, `originalPrice`, `title`, `desc` and `images`; pass only the fields to change; offline items are refused; price changes on multi-SKU items must go through the SKU tool; supply at least one field |
| `fishshop_sku_detail` | read-only | `itemId` | Multi-SKU details: returns `skus[]` (`sku_id`, `price_in_cent`, `quantity`, `specs`) plus the item status and base price; call this before changing SKU prices or stock |
| `fishshop_sku_update` | **write** | `itemId`, `updates[]` | Changes price/stock per SKU; the tool's parameter description says `[{ skuId, price, quantity }]`, but the current worker actually reads `sku_id` and `stock` (the price key is `price`); see "Risks and limitations" |
| `fishshop_item_polish` | **write** | `itemId` | Polish (擦亮), moving the item back up in the category feed; rate-limit sensitive, use with care |
| `fishshop_item_offline` | **write** | `itemId` | Takes an item offline (no longer publicly visible; it can be relisted) |
| `fishshop_item_delete` | **write** | `itemId` | Deletes an item (irreversible; the AI should recommend taking it offline by default, and delete only when the user explicitly asks) |
| `fishshop_category_recommend` | read-only | `title`, `imagesJson?` | Category recommendation: returns recommended category ids/names from the title and images; `imagesJson` is a JSON string containing an array of image URLs, default `'[]'`; used for pre-publish validation |
| `fishshop_data_tables` | read-only | none | Operations database table inventory: table names, column names and row counts (when `node:sqlite` is available); on older Node the fallback only returns the list of table names |
| `fishshop_data_query` | read-only | `sql`, `limit?` | Read-only operations database query: only a single `SELECT` / `WITH` is allowed, write keywords are rejected, an omitted `LIMIT` is filled with `limit` (default 200, range 1–5000), and the returned row count is always capped by `limit` |

Write operations are controlled by the `readOnly` config (default `false`; one switch downgrades everything to read-only).

**Worker invocation for platform tools**: `lib/worker.js` runs `run --with goofish-cli --with portalocker python <WORKER_PATH> <op> <JSON>` through `cliCommand`, with a 120-second timeout and a 16 MiB `maxBuffer`; it parses the last non-empty stdout line as JSON and requires `ok: true`, injecting `NO_COLOR=1`, `PYTHONIOENCODING=utf-8` and `GOOFISH_NO_CHROME_BOOTSTRAP=1`. When the worker file is missing the plugin still starts; every platform tool then returns "找不到 worker：… 请先安装并启用 dsh-vyra-xianyu-delivery 插件", while data tools keep working.

**SQL guard for data tools**: after stripping trailing semicolons, `lib/data.js` only admits SQL that starts with `SELECT` / `WITH`; SQL containing `insert` / `update` / `delete` / `drop` / `create` / `alter` / `attach` / `detach` / `pragma` (except `pragma table_info`) or an internal `;` is rejected. When no `LIMIT` is present it appends `LIMIT <clamp(limit, 1, 5000)>` (`limit` defaults to 200); whether or not the SQL carries its own `LIMIT`, returned rows are cut off once `limit` is reached. A missing database file errors with "数据库不存在：<path>（先启用闲鱼客服插件）". When `node:sqlite` is available the database is opened with `readOnly: true`; otherwise it falls back to `python` + `sqlite3` (30-second timeout).

## Skill

On enable, the `fishshop-ops` skill is automatically installed to `~/.dsh/skills/fishshop-ops` (content from the bundled `builtin-skills/fishshop-ops/SKILL.md`):

- It is copied only when the `~/.dsh/skills` directory already exists and the target `~/.dsh/skills/fishshop-ops` does not; an existing user skill with the same name is never overwritten; if `~/.dsh/skills` does not exist, it is not created and the skill is not installed (tools are unaffected).
- On plugin unload (`dispose`), the tools registered by this run are unregistered, and only skill directories copied by this run are removed.

The skill teaches the AI to optimize products through "read snapshot → propose plan → user confirms → apply → verify" (call `fishshop_account` first, then use the customer-service plugin's `xianyu_list_items` to find items → `fishshop_item_detail` → diagnose → propose → `fishshop_item_update` after confirmation → verify), to handle multi-SKU items via `fishshop_sku_detail` → `fishshop_sku_update`, to assist listing (`xianyu_draft_item` → `xianyu_preflight_draft` → `fishshop_category_recommend` to validate category → `xianyu_publish_item`), and to analyze orders/conversations/replies with SQL, along with risk-control red lines. The `xianyu_*` tools referenced by the skill come from the Xianyu customer-service plugin; those steps are unavailable when that plugin is not enabled.

## Division of labor with the Xianyu customer-service plugin

| Area | Owner |
|---|---|
| Buyer auto-replies, shipping, cards/coupons, cloud-drive shares | dsh-vyra-xianyu-delivery (untouched) |
| Item-side operations (price changes / polish / offline / delete / SKU) | this plugin |
| Operations data analysis | this plugin (reads its database read-only) |
| Listing/publishing | the customer-service plugin provides `xianyu_list_items`, `xianyu_draft_item`, `xianyu_preflight_draft`, `xianyu_publish_item`; this plugin adds category validation via `fishshop_category_recommend` |

## Risks and limitations

- Uses unofficial APIs, violating the Xianyu user agreement, with a risk of account restriction or ban; write operations are riskier than reads
- Polishing and batch price changes are risk-control-sensitive actions; the skill carries throttling discipline for them
- **Worker path depends on the sibling directory name**: the code looks for `plugins/dsh-vyra-fishshop/lib/../../vyra-xianyu-delivery/vendor/worker.py` (the sibling directory must be named `vyra-xianyu-delivery`, while the npm package name is `dsh-vyra-xianyu-delivery`); a different install layout makes the worker unavailable — platform tools error, but data tools keep working
- **`confirmWrites` is not implemented**: it is only a reserved config key; where human confirmation is required, the flow or skill must ask the user to confirm before calling a write tool
- **Boundaries of `fishshop_item_update`**: only handles items on sale; `patch.images` is passed to the worker; price changes on multi-SKU items are refused and must go through `fishshop_sku_update`; `patch` carries only the fields to change and omitted fields are not merged back
- **Inconsistent SKU update keys**: the parameter description and example in `lib/tools.js` say `skuId` / `quantity`, but `item-sku-update` in `worker.py` only reads `sku_id` / `stock` (`price` matches on both sides); passing `skuId` as the tool description says yields "找不到规格". Under the current implementation pass `sku_id` and `stock`, taking `skus[].sku_id` from `fishshop_sku_detail` as the source of ids
- **Data tools cover read-only queries only**: the SQL guard is a keyword and single-statement check, not a full SQL parser; returned rows are capped; a missing `dataFile` errors out and does not create a database
- **No automated tests**: the package has no `scripts` / `test`; `prototype/` (`v3.html`, `v5.html`, `REFERENCE.md`) and `scripts/export-cookies.py` are development reference files and are not in the `files` whitelist of `package.json`
- **Legacy description mismatch**: `package.json`'s description mentions "media", but there is no separate media tool; image changes go through `fishshop_item_update`'s `patch.images`

## File layout

```
plugins/dsh-vyra-fishshop/
├── index.js                              # Host entry: apply(ctx, config) registers tools and installs the skill
├── lib/
│   ├── tools.js                          # 11 tool definitions and the readOnly guard
│   ├── worker.js                         # Invokes sibling vyra-xianyu-delivery/vendor/worker.py
│   └── data.js                           # Read-only operations database access (node:sqlite / Python fallback)
├── builtin-skills/fishshop-ops/SKILL.md  # Bundled skill text
├── cordis.patch.yml                      # Plugin row and default config
├── icon.svg
├── README.md
├── README.en.md
├── assets/qq-group.png                   # Community QR code (published)
├── prototype/                            # Development reference, not published
│   ├── REFERENCE.md
│   ├── v3.html
│   └── v5.html
└── scripts/export-cookies.py             # Development helper script, not published
```

## Tests

There are currently no automated tests and no `test` script in `package.json`. After changes, smoke-test manually in the host:

1. Call `fishshop_account` to confirm the account mode and worker chain;
2. Call `fishshop_data_tables` / `fishshop_data_query` to confirm the local operations database is readable;
3. Turn on `readOnly: true` and call a write tool to confirm it returns the read-only refusal;
4. Check that `~/.dsh/skills/fishshop-ops` is installed and cleaned up on uninstall as expected.

## Community

Questions, feature requests, or a look at how others use it? Join the QQ group (group number 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ community group QR code, group number 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT

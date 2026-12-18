# Free Model (Vyra Free Model)

[简体中文](README.md) · **English**

Free models that work as soon as you install them. No registration, no API key, no need to know
what a "channel" or "adapter" is — **you can start chatting in two steps or fewer.**

```sh
dsh plugin --profile web add dsh-vyra-free-model
```

---

## Quick start

### Step 1: Install

In DSH's plugin market, search for "Free Model", click install, and reload the web UI.

After installation, a **Free Model** group appears in the model picker, with
**Auto (recommended)** selected by default. You can start chatting right away — the accounts and
your own API keys below are optional.

### Step 2 (optional): Log in to a domestic account for more quota

Settings → Free Model → the **Accounts** block.

Each product has its own **Log in** button: Qoder China, Qoder International, TRAE, ZCode,
MiniMax, Youdao LobsterAI, iFlytek Loomy, Cline. **SenseTime Raccoon** is folded under **More**.
CodeBuddy / WorkBuddy also appear as account providers in the same account list, alongside the
products above.

Clicking **Log in** **opens the authorization page in your system browser**, and at the same time
shows a **login authorization dialog** containing the full authorization link, which you can
open with one click, copy, or select. If the browser did not open automatically, copy the link
into any browser to finish authorizing.

Once login completes, the card changes to "Logged in" and shows the account nickname, balance,
and whether today's credits have been claimed.

**Multiple accounts**: each product supports multiple accounts — click **Add account** and log in
again. Each account gets its own row with **Disable / Enable / Delete**; disabling only affects
automatic account selection and keeps the credential. Deleting refreshes the list immediately.

**The same account is never logged in twice**: after login, the plugin checks the credential's
user id / phone / email / nickname. If the account is already in the list, the new duplicate record
is removed automatically and a message says "This account is already logged in".
**Refresh credits** queries all accounts' balances; **Claim again** claims today's credits per product.

> You can use the free models above without logging in. Logging in only adds more quota.
> Credits are **claimed automatically once per product each day** (first attempt within about 60
> seconds after the plugin starts, then every 24 hours), silently on success. On failure the card
> shows "The last automatic claim did not succeed." and a **Retry** button.
> If an account's product is also handled by "Our Free Model", the card explains this and disables
> this plugin's login entry, so the two sides do not bind the same account twice.

Google Gemini is not listed: this machine cannot reach `accounts.google.com`, and a login button
that can never complete is worse than no button.

#### CodeBuddy / WorkBuddy

They are right there in the **Accounts** list, alongside Qoder, TRAE and the other providers, with
the same multi-account support, balance display and daily claiming. After login their models join
the **Free Model** group above and appear in the picker alongside Kilo's models.

- The protocol comes from the MIT-licensed `dsh-codebuddy` project; login uses the official IDE plugin's billing and login endpoints
- Tencent blocks DSH's original prompt text, so before sending a request the plugin replaces known
  trigger phrases in the system prompt and history with neutral wording (`BLOCKED_PATTERNS`)
- Account tokens are stored in `~/.dsh/dsh-vyra-free-model/buddy.json` (0600), local only

### Step 2b (optional): Models with your own key

The **Models with your own key** card supports any OpenAI-compatible endpoint and has built-in URL
presets for Doubao (Volcengine Ark), Kimi, Zhipu GLM, SiliconFlow and DeepSeek. Enter the Base URL
and Key and click **Detect models**; its models join the same **Free Model** group.

- **Doubao has no anonymous free endpoint**; its free quota and account are tied to a Volcengine Ark API key
- The key is stored only in `~/.dsh/dsh-vyra-free-model/settings.json` (0600); the API only returns
  whether a key has been saved and never returns the key itself
- Leaving the key blank when saving keeps the existing key unchanged

---

## More plugins and the DSH usage guide

At startup the plugin does three things:

1. **Installs the `vyra-dsh-guide` skill**: written to `~/.dsh/skills/vyra-dsh-guide/SKILL.md`
   (rewritten only when the content changes). After that, when you ask the Agent "how do I use DSH",
   "which plugins should I install" or "set up a workbench for me", it first learns your scenario
   (at most 3 questions), then recommends 2–3 tiers of plugin combinations, prioritizing Veyra
   sources. The installation instructions in the guide pin a repository commit
   (`git+https://...#<commit>&path:/plugins/<plugin>`), use the `plugin_market` / `plugin_manager`
   tools and the `vyra-market` CLI, and explain the caveats of the jsDelivr fallback.
2. **Shows a permanent "Want more?" card at the bottom of the settings page**: clicking **One-click
   install plugin market** will
   - add the Veyra plugin source to **Settings → Plugins → Index sources** (skipped if already added);
   - if `dsh-vyra-plugin-market` is not installed, install it at the commit pinned in the plugin
     market prompt; after restarting DSH you can open it from the sidebar or the plugins page;
   - if it **is already installed**, change the button to **Update plugin market**, make sure the
     index source exists, update it via the host's `updateBundle` to the latest version in the
     index, and show `vold → vnew`; when there is no newer version it says "The plugin market is
     up to date."
   - when the current DSH version does not support one-click installation, the card says to install
     manually from **Settings → Plugins**.

   The card also carries four DSH tips: state your goal directly; ask the Agent for plugin
   recommendations if you do not know where to start; restart DSH after installing plugins; the
   market installed here and the one in **Settings → Plugins** are the same. On install or update
   failure the card shows the reason returned by the host.

3. **The page title row always has "QQ group" and "GitHub" on the right**, on the same line as the
   title and right-aligned, so you do not have to scroll to the bottom. Clicking QQ opens a QR
   popover (scan to join, or copy group number 1121362543 directly; press Escape to close). The QR
   code is served by the plugin's own route `/api/dsh-vyra-free-model/assets/qq-group.png`, with no
   external image host and not inlined as base64.

These two entries use the same button style as **Refresh credits** and **Add account** (same size,
corner radius, text color and hover effect), so the whole page shares one button language.

> All colors come from the host's theme variables (background and text used in pairs), so they stay
> legible in light, dark and custom themes such as Free Theme, and hover never makes text vanish.

---

## What the UI looks like

The settings page (`dsh-vyra-free-model`, `order: 36`, tab **Free Model**) from top to bottom:

| Block | Expansion | What you do here |
| --- | --- | --- |
| **Title row** | Always shown | Page title on the left; **QQ group**, **GitHub** and the master switch for the whole model group right-aligned on the right. When disabled the page says "Disabled. Models will not appear in the picker; you can turn this back on anytime." |
| **Models** | Collapsed by default; summary shows "N models · Auto (recommended)" | View the model list and availability; **Recheck** in the top right (up to about 90 seconds) refreshes the catalog and sends a real request for each model |
| **Accounts (optional)** | Collapsed by default; summary shows "Not logged in" or "N logged in" | Log in to domestic accounts (including CodeBuddy / WorkBuddy), manage multiple accounts, balances and daily claiming; **Refresh credits** in the top right |
| **Models with your own key (optional)** | Collapsed by default | OpenAI-compatible endpoints such as Doubao, Kimi, Zhipu GLM, SiliconFlow and DeepSeek; add, detect, edit and delete endpoints |
| **Want more?** | Always visible at the bottom | One-click install or update the plugin market, add the Veyra plugin source, plus DSH usage tips |

Click a block title to expand or collapse it. When expanded:

- **Models**: each row shows a vendor tag, context length, image support and probe state; **Auto** comes first, and after one turn it shows the actually routed model, context and vision support (before any turn it says "The actual model appears after one run"). By default the other models show the first 5; expanding shows all (including CodeBuddy / own-key models). Each probe state is one of Available / Rate limited / Unavailable / Unconfirmed / Not detected. At the bottom of the block is the auto-switch toggle, whose button reads **Off** or **On** according to current state.
- **Accounts**: login dialog, login status, credits and daily claim, enable/disable/delete per account; when claiming fails the card shows a note and **Retry**.
- **Models with your own key**: pick a preset or fill in name, Base URL and API key; detect models, view the list, edit, delete. Saving with a blank key keeps the old key; the API only returns `hasKey`, never the key.

The model source is shown in the **Models** block: the Kilo AI public free gateway (default
`https://ai-gateway.kilo.ai/api/v1`, override with the `VYRA_KILO_BASE` environment variable),
keeping only `isFree` models from the listing. The catalog is fetched about 1.5 seconds after
startup and then refreshed in the background every 30 minutes; **Recheck** refreshes the catalog and
probes immediately. Each row carries a vendor tag. The default route is `vyra-free` with label
**Free Model**, and the auto-selection id is `kilo-auto/free`.

**Availability states**: probing sends a real 1-token request to `/chat/completions`, with a
12-second timeout and concurrency limit 4. Results are:

- **Available**: 2xx;
- **Rate limited**: 429 or 402;
- **Unavailable**: 404, or the upstream explicitly reports the model as missing / withdrawn / unknown;
- **Unconfirmed**: timeout, transport error, 5xx or other errors;
- **Not detected** right after loading, before any probe.

**Only "Unavailable" is removed from the picker**; rate-limited, timed out and 5xx models are only
labelled and stay — one temporary outage should not hide a model.

**Auto selection**: after the first turn finishes, the model picker and settings page show the
actually routed model name, context length and image support. When context is missing it falls back
to 131072; when max output is missing it falls back to `min(window / 4, 65536)`; vision support
comes from the catalog's `architecture.input_modalities`.

**Auto-switch models** (on by default): when auto selection fails, the adapter keeps trying down the
fallback list, for **at most 3 models in total**: first `Auto`, then up to 2 fallback models ordered
"working probes first, the rest after" (the adapter takes the first 5 candidates and then slices 2).
It switches only when **no content has been output yet**, and retries only transport failures or
errors returned before any output starts; once content has been output it never switches
mid-answer, avoiding duplicated text on screen. For SERVER / TIMEOUT / TRANSPORT errors it retries
at most once more; it does not retry 429. Only if all fail do you get the error.

---

## Data, API and configuration

- Data directory: `~/.dsh/dsh-vyra-free-model` (when `DSH_HOME` is set, `$DSH_HOME/dsh-vyra-free-model`).
- Files: `catalog.json` (cached model catalog), `settings.json` (`{ enabled, endpoints, autoSwitch }`), `probes.json` (probe results), `auto.json` (actual route), `buddy.json` (CodeBuddy / WorkBuddy accounts and models), `usage.json` (per-day per-model token usage, retained 30 days).
- All JSON is written atomically via temp file + rename with mode `0600`; corrupt files are backed up as `.corrupt-*`; writes are coalesced over about 800ms.
- No key content is ever returned by the API; saving an endpoint with a blank API key keeps the existing key; Base URLs accept only `http(s)` and reject URLs containing credentials.
- The plugin has no Cordis `config` fields (`config: {}` in `cordis.patch.yml`); behavior switches live in `settings.json` driven by the settings page.
- Supported HTTP routes use the prefix `/api/dsh-vyra-free-model`: `GET /summary`, `GET /diag`, `GET /credits`, `GET /assets/<file>` (safe filenames such as the QQ QR code), `POST /recheck`, `POST /enabled`, `POST /auto-switch`, `POST /accounts/refresh`, `POST /accounts/dedupe`, `POST /credits/claim`, `POST /channel`, `POST /buddy`, `POST /endpoints`. Routes perform a same-origin check and reject requests carrying `x-forwarded-for`; errors use uniform JSON.
- `/channel` accepts only allowlisted methods: `provider.status`, `account.create`, `account.list`, `account.update`, `account.delete`, `credits.claimAll`, `credits.status`; when the host's channel-pack is available it uses its call service, otherwise it falls back to HTTP `/api/channel-pack`.
- The reason for an automatic claim failure stays in `accounts.claimFailedAt` for the card to display; successes are silent.

---

## Known limitations

Honesty matters more than sounding good. All of the following are real behavior of the current version:

1. **The free pool belongs to upstream, not us.** These models are provided by a third-party free pool; upstream may adjust, rate-limit or retire any model at any time. If one suddenly becomes unavailable, waiting a while or switching models usually works.
2. **Prompts may be logged by upstream.** Free pools commonly log requests to improve their service. **Do not send sensitive content through free models** — passwords, ID numbers and internal company material do not belong here.
3. **Free quota is limited.** Each model has its own free quota and reports quota exhaustion when used up. That is not a failure — wait for it to recover, or log in to accounts for more.
4. **Credits belong to each provider.** Credits from logged-in accounts belong to the corresponding product; rules, expiry and stacking are decided by that product. This plugin only claims them for you and does not guarantee a successful claim.
5. **No guarantee of continuous availability.** Upstream APIs, authorization flows and page structures may change. When something breaks, the settings page gives you a plain-language message and **Retry**, not a blank page.
6. **The Tencent account protocol is a reverse-engineered implementation.** CodeBuddy / WorkBuddy prompt-fingerprint blocking rules may be added at any time, requiring updates to the built-in neutral wording. Failures are reported honestly and never retried silently.
7. **Own-key endpoints are your responsibility.** Free quota, billing and terms for Doubao and similar services belong to their vendors; this plugin only forwards requests and does not manage or refund them.
8. **Local forwarding and tool configuration currently have no UI entry.** The code still includes a local OpenAI-compatible forwarding gateway (`/forward`, `/forward/key`, bound only to `127.0.0.1`, trying ports from 8899 up to 10, serving `/v1/models`, `/v1/chat/completions` and a Responses-shaped endpoint, 8MB request body limit) and Claude Code / Codex configuration and launchers (`/configure/status`, `/configure`, `/configure/restore`, writing `vyraFree` in `~/.claude/settings.json` and `model_providers.vyra-free` in `~/.codex/config.toml`, generating `claude-vyra` / `codex-vyra` launchers under `~/.dsh/dsh-vyra-free-model/bin/`, with `.vyra-bak-<stamp>` backups and restore). **The current settings page does not render these blocks**, so they cannot be enabled or configured from the UI; their UI entry is unfinished in this version — do not advertise them as working features.
9. **Usage statistics currently have no UI.** `usage.json` records per-day, per-model token usage and keeps 30 days, but the settings page shows no usage panel.
10. **Google Gemini is not in the account list.** This machine cannot reach `accounts.google.com`, so no login entry that could never complete is offered.

---

## Acknowledgments

The plugin's account capabilities come from several upstream projects, credited here:

- **channel-pack** — by **Jet**, MIT license; the copy distributed with this package is in
  [`vendor/channel-pack/LICENSE`](vendor/channel-pack/LICENSE) and
  [`vendor/channel-pack/NOTICE.md`](vendor/channel-pack/NOTICE.md).
- **Our Free Model** — by Ebony-Vinyl. This plugin's free-model lane, forwarding port and settings
  page design were cut down from it. If you need fuller features (multiple lanes, a usage panel,
  more channels), install that instead.
- **dsh-codebuddy** — by muti2607. The CodeBuddy / WorkBuddy login protocol and prompt sanitization
  rules were ported from it (MIT; license copy at
  [`assets/licenses/dsh-codebuddy-LICENSE.txt`](assets/licenses/dsh-codebuddy-LICENSE.txt)).

## License

MIT. See [LICENSE](LICENSE).

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).
You can also open the QR code from **QQ group** on the right of the settings page title row.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

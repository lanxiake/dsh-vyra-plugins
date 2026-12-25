# Xianyu Hunter (dsh-vyra-xianyu-hunter)

[简体中文](README.md) · **English**

A seller-side product-research panel for Xianyu (Goofish): AI understands the need → breaks it into search keywords → filters results by relevance → surfaces opportunity insights and listing plans. It includes a real DSH-session AI assistant popup (history browsing, resume after restart) and multi-account QR login with rotating collection to reduce risk-control exposure.

**Research only, no publishing.** Listing is left to other plugins; this plugin only answers “is it worth doing, what should I charge, and how should the title be written”.

---

## Screenshots

![Xianyu Hunter screenshot 1](./assets/screenshots/01-research-dashboard.jpg)
![Xianyu Hunter screenshot 2](./assets/screenshots/02-keyword-compare.jpg)
![Xianyu Hunter screenshot 3](./assets/screenshots/03-ai-insights.jpg)
![Xianyu Hunter screenshot 4](./assets/screenshots/04-listing-plan.jpg)

## What it solves

When researching products on Xianyu by hand, searching keywords runs into three problems:

1. **You don't know which keywords to search** — one need has several phrasings, and missing one can cut your sample in half
2. **Search results are noisy** — searching “闲鱼客服” mixes in Weibo memberships and courier vouchers
3. **The numbers are hard to interpret** — how much supply is a lot? What price is right?

This plugin addresses them with: AI keyword expansion, AI relevance classification, and metrics + insights + plans.

---

## Prerequisites (important)

Collection depends on the local machine, **so it does not work right after installation**:

| Dependency | Notes |
|---|---|
| **uv** | Used to run `uv run --with goofish-cli` |
| **goofish-cli login state** | You must have scanned the QR code to log in to Xianyu once yourself; the cookie is at `~/.goofish-cli/cookies.json` |
| **Browser** | Uses Edge (`msedge`) by default; if Edge is not installed, set `GOOFISH_BROWSER_CHANNEL=chrome` |

**Without a login state, not a single search can run.** The panel will show “running normally”, but collection will fail; the error message is in the collection log.

Install goofish-cli and log in:

```bash
uv tool install goofish-cli
goofish auth login      # scan the QR code to log in to Xianyu
```

---

## Installation

```bash
dsh plugin add dsh-vyra-xianyu-hunter
```

Or from source:

```bash
git clone https://github.com/lanxiake/dsh-vyra-plugins
cd dsh-vyra-plugins/plugins/dsh-vyra-xianyu-hunter
dsh plugin link .
```

---

## Running the collector standalone

The collector is a Python script that can be debugged separately from the plugin. Since phase 2, collection has two steps:

```bash
cd plugins/dsh-vyra-xianyu-hunter/collector

# Step 1: search by keyword and write snapshots-<today>.jsonl
uv run --with goofish-cli python collect.py 闲鱼自动发货

# Step 2: fetch all detail fields by item ID and write details-<today>.jsonl
uv run --with goofish-cli python collect.py --details 1104106996350,1023456789

# Other common flags: read keywords from a file, set the data directory, pin one account, adjust gap and daily limit
uv run --with goofish-cli python collect.py --file keywords.txt --limit 30
uv run --with goofish-cli python collect.py --data-dir /path/to/data --account 2221xxxx 关键词
uv run --with goofish-cli python collect.py --gap 10-20 --daily-limit 30 --no-rotate 关键词
```

Output directory priority: `--data-dir` > `XIANYU_DATA_DIR` environment variable > `data/` next to the script. `--details` only fetches details and does not search; `--account` pins one account and disables rotation.

**Relevance is filtered before fetching details.** The search stage only stores search-page snapshots and makes no relevance judgement. Only after Node classifies items against the topic intent and picks the items to fetch does it call `--details` for detail pages. Searching “闲鱼客服” returns unrelated high-heat items such as Weibo memberships and KFC vouchers whose descriptions merely mention “不用联系客服” in passing — fetching details without filtering would just pull back irrelevant copy.

---

## Data storage

Everything defaults to `$DSH_HOME/xianyu-hunter/` (`DSH_HOME` defaults to `~/.dsh`):

```
data/
  topics.json            Opportunity topics (raw need, intent, keywords, stage, decision)
  decisions.jsonl        Decision records (append-only: verdict, reason, draft, metric snapshot at that moment)
  topic-plans.json       Topic plan cache (three title + description variants by product form)
  delivery-cache.json    AI-classified seller delivery methods (per topic)
  subjects.json          Research subjects (the collection unit for each search keyword; topics reference them via keywords[].subjectId)
  watches.json           Monitor rules
  alerts.json            Alert records
  judge-cache.json       Classification cache scoped to topic intent (key topicId::intentHash::itemId)
  judge-overrides.json   Manual overrides (kept across intent changes)
  relevance-cache.json   Legacy relevance-judgement cache
  item-overrides.json    Manual additions/removals of sample items
  research/              In-depth research reports (markdown)
  assistant.json         Session id, history list and current subject context for the AI assistant popup
  accounts-state.json    Multi-account collection health (today's usage, success rate, cooldown, last used)
  snapshots-YYYY-MM-DD.jsonl   Daily search snapshots (title and summary are stored separately)
  details-YYYY-MM-DD.jsonl     Daily detail fetches (browse, want, collect, sold, publish date, seller profile, body text, etc.)
```

To move it, change `dataDir` in the plugin settings. The `XIANYU_DATA_DIR` environment variable overrides it as well (for tests only).

**Snapshots are read-only.** Deleting sample items in the UI does not delete snapshots; the change is recorded in `item-overrides.json`, so re-collection never wipes your manual changes.

**Title and summary are stored separately.** The search API concatenates the title and summary into one `title` field; the collector splits them into `title` and `summary` before writing. Older snapshots are split automatically on first read (and older data with details uses the exact title from the detail body to correct it).

**Item details are stored in a separate file.** The full fields fetched by `--details` go into `details-YYYY-MM-DD.jsonl`, with the latest record winning per item; the legacy `description` field in snapshots is still read for compatibility. Items with a detail body are preferred as imitation samples, because search-page summaries are usually only 100-150 characters and cannot teach a multi-section structure.

---

## Main features

### Opportunity topics

One sentence of need → intent + up to 5 search keywords → three-way classification (direct competitor / alternative form / irrelevant).

- **Intake**: Enter a need (e.g. “微信小程序、APP、网站代发布”); AI produces a structured intent (core service, synonyms, target customers, product form, must-haves, exclusions) and up to 5 search keywords, each pre-checked for available supply; falls back to rule parsing when no model is available.
- **Collection**: Search → classify → details runs as a background job, with the page refreshing progress every 1.5 seconds and resuming when you come back. Detail budget: on the first round, fetch details for the top 20 direct competitors by want count (filling any shortfall with alternative forms); afterwards, only fetch newly appeared direct competitors (up to 20) plus the want-count top 5 not fetched today. You can also fetch a single item's details from its item drawer.
- **Filter**: Classify every sample against the topic intent, falling back to rules when no model is available; open an item to see details (browse count, conversion rate, days listed, daily wants, service sold count, seller profile), want-count history and manual overrides (kept across intent changes).
- **Analyze**: 10 metrics over direct competitors only (total wants, median daily wants, median want conversion rate, seller count, top-3 seller concentration, median price, new sellers in the last 30 days, items listed in the last 30 days, median per-item want delta, alternative forms) plus listing-age groups, publish months, top sellers, price bands, keyword contribution, topic round-over-round comparison, and a 5-dimension opportunity score (pending calibration). Every number, table row, bar and seller card opens a drawer explaining the definition, coverage and underlying items; items open their detail drawer, with “← Back” stepping back through the drawer stack. The old per-keyword research / compare / insight reports live behind the “逐词报告（旧）” (Legacy per-keyword reports) toggle.
- **Decide**: Review the opportunity score and an AI decision draft (it may only cite numbers that appear in the analysis; numbers not in the fact list are flagged as “可能是模型编的” — possibly made up by the model), pick “Do / Watch / Drop” and write a reason, and the decision is recorded in `decisions.jsonl` (append-only, with a snapshot of the metrics at that moment). Saving also changes the collection cadence: Do → daily, Watch → every 3 days, Drop → stopped; Do moves to Plan, Watch / Drop move to Track.
- **Plan**: Produces three title + description variants (feature-led / pain-point-led / price-led) based on the product form in the topic intent (resource / tool / service / other), imitating direct competitors that have a detail body, with pricing anchored on the direct competitors' P25 / P50 / P75. Each variant is checked against the form's must-answer items (for services: process / turnaround / what the buyer provides / what if it fails) and risky wording (services may not promise “包过” / “保证通过”); templates are used when no model is available. Variants can be copied as Markdown; “交给发布插件建草稿” calls the same-origin RPC of “闲鱼自动发货” (`/api/xianyu-delivery/rpc`, `draftSave`) to create a product draft (no images or category; never publishes automatically, and missing plugin / signed-out account yields a clear message). Plans are cached in `topic-plans.json`. The legacy per-keyword plan's handoff uses the same endpoint.
- **Track**: Change the collection cadence and see the next due time; topic-level alert rules over direct-competitor metrics (total wants, daily wants, seller count, top-3 concentration, median price, new sellers, per-item want delta, seller-count change, etc.) are evaluated once each round (search → classify → details) has fully finished, and pushed to the panel red dot and IM; the review table compares the metrics at decision time with now, green for better and red for worse, and every row opens its definition. Watch targets can be added from a seller card's “加入盯梢” or from “+ 盯梢” on Track (item link / seller) and removed per row; legacy per-keyword rules with a matching metric (median price, total wants, opportunity score) can be migrated with “迁成课题规则”, while supply and want density have no topic equivalent and are skipped with an explanation. The old per-keyword monitor lives behind the “逐词监控（旧）” toggle.
- **Auto collection**: When due, one topic per tick runs the full three-step collection; legacy subjects that belong to no topic are still collected keyword by keyword as before.
- **Data files**: Topics live in `topics.json`; classification is cached in `judge-cache.json` (key `topicId::intentHash::itemId`, invalidated automatically when the intent changes); manual overrides live in `judge-overrides.json`; details are stored in `details-YYYY-MM-DD.jsonl`.
- **Migration**: Legacy research subjects are migrated to topics automatically on first start; `subjects.json` is kept and still serves as the collection unit for each search keyword.

**0.6.0 field test (2026-12-18, DSH desktop client, real-account collection)**: all phase-1 acceptance checks in design section 10 passed.

- “微信小程序、APP、网站代发布” produced core service “代发布”, 3 target customer groups and 5 search keywords (小程序代上架 / APP代上架 / 小程序代发布 / 网站代上线 / 代提交审核), all with supply.
- Real collection succeeded for all 5 keywords (about 7-9 seconds per keyword, with account rotation); the three filter tabs showed 51 / 28 / 68, with AI classifying 147 items; direct competitors contained no source-code, template or membership products (the only title containing “源码” was “有源码不会部署网站？专业代上线”, a website deployment service).
- Clicking a title opens the detail drawer; after overriding an item to “irrelevant”, the list went 51 → 50 and irrelevant 68 → 69, and the drawer showed “manual judgement” and “original automatic judgement: direct competitor”; after “restore automatic judgement” it returned to 51 / 28 / 68.
- After adding “马甲包、Taptap” to the exclusions in Intake and saving, returning to Filter re-judged against the new intent (`intentHash` changed, invalidating the cache): direct competitors 51 → 41, alternatives 28 → 21, irrelevant 68 → 85; “APP上架/苹果/谷歌/马甲包/白包” and “Taptap游戏上架服务” moved out of direct competitors.
- At the time, Analyze / Plan / Track let you switch among the 5 search keywords at the top, and the research, compare, plan, monitor and alert pages worked; legacy keyword objects kept their stage and collection dates after migration. (The 0.6.0 acceptance record is kept as written; since phase 2 the Analyze page defaults to the new “Topic Analysis”, the old per-keyword pages sit behind the “逐词报告（旧）” toggle, and Plan / Track still switch keywords at the top.)
- Screenshots were left locally in `%TEMP%`: `dsh-v-12.png` (topic list), `dsh-v-21.png` (new-topic confirmation), `dsh-v-25.png` (collection complete), `dsh-v-37.png` (detail drawer), `dsh-v-38.png` (override), `dsh-v-39.png` (restore automatic judgement), `dsh-v-48.png` (re-judge after intent change), `dsh-v-49.png` (multi-keyword switching in Analyze), `dsh-v-54.png` / `dsh-v-57.png` (Plan / Track switching).

**0.8.0 field test (2026-12-18 to 12-19, DSH desktop client, real-account collection)**: all phase-3 acceptance checks in design section 10 passed (automatic cadence scheduling was not awaited in real time and is covered by unit tests; IM push was not configured).

- Analyze → “AI 归类交付方式” classified 20 top sellers and wrote `delivery-cache.json`, showed “已归类 20 个卖家”, and seller cards switched to “（AI 归类）”; compared with rule-based labels, “全职上架刘” changed from “其他” to “提供账号资质”, and pitch lines are quoted verbatim from the listing text.
- Decide: opportunity score 53 (demand 65 / trend 0 / competition 39 / price room 100 / barrier 86); “生成草稿” suggested “观望” with 4 reasons and explicit data gaps; saving “观望” with a reason appended one record to `decisions.jsonl` (about 1.6 KB), changed the topic badge to “决策：观望”, set cadence to every 3 days with the next run at 12/21 22:00, and jumped to Track; the review table showed 8 unchanged rows (1 lacked data), and clicking one opened the “日均想要中位数” definition drawer (0.4, coverage 18 / 41, 18 items).
- Plan (service form): must-answer items were process / turnaround / what the buyer provides / what if it fails, with no “网盘” or “许可证” wording; variants A / B / C were each “必答 4/4” and passed compliance checks, priced at ¥16.2 / ¥47.25 against direct-competitor P25 ¥18 / median ¥63 / P75 ¥100, with service-flow / case-screenshot / price-table material slots; “复制方案 A（Markdown）” produced title, pricing, description, must-answer, compliance and material sections; clicking a sample row opened its item drawer.
- Fixed a regression found during acceptance: switching to “逐词方案（旧）” no longer loaded the legacy plan (“没有拿到方案” instead) because the legacy `plan` request was gated on the old tab; the legacy view now loads its plan and shows the 5 keywords and three legacy variants (covered by a new assertion in `tests/topics-ui-check.mjs`).
- Track: added the topic rule “卖家数 >= 30” (current 37) and clicked “立即复采”; the daily quota was already 50/50 so all searches failed and no new snapshot was written, yet finishing the job still evaluated topic alerts and created “微信小程序、APP、网站代发布｜卖家数 37 >= 30”, shown under “最近告警 (1)”; evaluating again within 6 hours returned created 0 (throttle works).
- Cross-day re-collection (12-19 00:01): “立即复采” ran the full search 5 keywords → judge 146 items (direct competitors 38 / alternatives 25 / irrelevant 83) → 25 details, leaving today's usage at 30/50 after the round; the new snapshot was written to `snapshots-2026-12-19.jsonl`, and Analyze showed detail coverage 33 / 38, per-item want delta 0.0 (22 comparable) and opportunity score 52.
- Cross-day quota reset: after local midnight the panel still showed “0 accounts available · 50/50 used” because the panel compared UTC dates while the collector uses local dates; `account.js` now uses the local date and a refresh showed “1 account available · 30/50 used” (covered by `tests/account-state-test.mjs`).
- Review table (decided 12-18 watch · now 12-19): daily-want median 0.4 → 0.0 (-90.2% red), total want 4,601 → 2,707 (-41.2% red), conversion median 24.0% → 18.0% (-6.0pt red), sellers 37 → 35 (-5.4% green), top-3 share 69.6% → 75.7% (+6.0pt red), new sellers in 30 days 0 → 6 (red), price median ¥63 → ¥59.5 (-5.6% red), per-item want delta 0.0 (no decision-time value, not comparable), opportunity score 53 → 52 (flat); the footer read “6 项指标变差、1 项好转；当初「观望」的依据在松动，建议重新评估”. The 6-hour throttle kept the recent-alert list at the single 12/18 23:51 alert.
- Found and fixed during acceptance: the topbar alert bell had been lost in the refactor so the panel red dot could not show; restored the bell and unread badge, sorted the alert popup newest-first, added “看课题” on topic alerts to jump to the topic's Track stage, and refreshed alerts after topic changes / collection finishes (covered by `tests/topics-ui-check.mjs`).
- Automatic cadence scheduling was not awaited in real time (next run 12/22 00:01) and is covered by `tests/topic-jobs-test.mjs` and `tests/scheduler-test.mjs`; screenshots are in `%TEMP%`: `dsh-v-80-01.png` (AI classification), `dsh-v-80-02.png` (decision draft), `dsh-v-80-03.png` (saved decision → Track + review), `dsh-v-80-04.png` (review-row drawer), `dsh-v-80-05.png` (service-form plan), `dsh-v-80-06.png` (plan sample detail), `dsh-v-80-07.png` (legacy plan after fix), `dsh-v-80-08.png` (topic rule), `dsh-v-80-09.png` (recent alert), `dsh-v-90-08.png` (cross-day Analyze), `dsh-v-90-09.png` (cross-day review table), `dsh-v-90-10.png` (alert bell popup).

### Research subjects

Three types:

- **Keyword**: e.g. “小红书下载”, collected automatically every day
- **Item**: watch a specific competitor item
- **Seller**: watch all active listings from a seller

When creating one, you can enter a one-sentence need (e.g. “能自动回复买家的闲鱼工具”); AI splits it into several search keywords
**and first verifies that each keyword actually has items on Xianyu**, so keywords with no supply never become empty subjects.

After splitting, it does not create them automatically; it first shows a confirmation dialog:

```
☑ 闲鱼客服工具      有货 · 30 条 · 供给 3,408
☑ 闲鱼自动回复  (已在列表)  有货 · 30 条
☐ 闲鱼发货工具      没查到商品：xxxxx
```

- Keywords are editable inputs — **change them directly** if AI split them badly, no need to start over
- By default only “has supply and not already present” is checked
- Keywords with no supply are marked red with the reason; ones already in the list are greyed out
- The bottom button shows “Create N subjects”, with N updating live as you tick boxes

When you don't need AI splitting (a short keyword), the input creates a subject directly.

### AI relevance filtering

Xianyu search results contain many irrelevant items. The plugin uses a model to judge item by item whether it is the same kind of product, with a reason for each verdict.

- Shows relevant items by default; switch to “excluded” to see the reasons
- Falls back to deterministic rules automatically when no model is available, without blocking
- Results are cached per subject, so reopening does not call the model again

### Ask the AI assistant (bottom-right popup)

The “助手” (Assistant) button at the bottom right opens a unified AI assistant popup, the same as “内容决策” and “闲鱼管家”: docked bottom-right by default, draggable title bar, resizable from the bottom-right corner, double-click the title bar to reset; position and size are stored in browser local storage (`dsh.vyra.assist.hunter.box.v1`; older small-size records are repositioned under v2).

Behind the popup is a **real DSH session**, not a chat box invented by the plugin:

- The session is titled “闲鱼猎手 · AI 助手” and can also be found in the session list on the left
- The message body and input use the host session components directly; model selection, upload, stop and streaming output all come from the host
- The currently selected research subject is sent to the AI as context with each message; the popup shows an opening hint and capability cards when opened
- The session and context are stored in `assistant.json` in the data directory, and the previous session is resumed automatically after restarting DSH

The popup has “历史” (History) and “新会话” (New session) in the top-right:

- **History** lists sessions created by this plugin (plus title-matching sessions), sorted by last activity, showing current session / running / time
- Click any entry to switch to it and continue in the same session, without creating an empty session
- **New session** creates a real DSH session and switches to it; old sessions are not deleted and can always be reopened from History or the left sidebar

> The “深度研究” (deep research) entry in the popup from earlier versions has been removed; product analysis uses the research / plan workflow above and the AI assistant conversation.

### Multi-account QR login and rotation (risk-control mitigation)

There is an “账号管理” (Account management) entry at the top, or you can enter from the “账号” tab on the right. It manages the pool of Xianyu accounts used for collection:

- **Add account by QR code**: reuses the login component from the “闲鱼客服” plugin (`vendor/worker.py`), showing a QR code with live SSE status; scanned accounts are archived in `~/.goofish-cli/accounts/`, shared with the Xianyu customer-service plugin without overwriting each other. If that plugin is not installed the page says so clearly, while existing accounts can still be listed and used
- **Account list**: shows nickname / unb / today's usage / success rate / remaining cooldown / whether today's quota is used up; you can “probe” the login state or “remove” an account (removed from the collection pool only, not logged out)
- **Rotating collection**:
  - Prefer a different account for each keyword: score accounts by health and today's usage to spread requests evenly
  - Wait a random gap between two collections on the same account (default 8-15 seconds, enforced across processes; a fixed interval is a machine signature)
  - Accounts that hit risk control (slider, verification, `RGV587`, etc.) enter automatic cooldown (default 30 minutes), and that keyword is retried with the next account
  - Daily search count per account is capped (default 50)
- Health and usage are stored in `accounts-state.json` in the data directory, next to snapshots

Configuration (`cordis.patch.yml`):

```yaml
accountDailyLimit: 50         # Daily search cap per account
accountGapMin: 8              # Minimum gap between requests on the same account (seconds)
accountGapMax: 15             # Maximum gap (seconds)
accountCooldownMinutes: 30    # Cooldown after hitting risk control (minutes)
```

> Multiple accounts only spread the risk. Under the same computer and IP, risk control is not eliminated; for more stability, combine with changing IP and lowering collection frequency.

---

## Monitoring and alerts

Set rules as “metric + comparison + threshold” and get notified when exceeded (red dot in the panel / IM).

Per-keyword rule metrics: supply, median price, want density, total wants, opportunity score. Topic rules (created on a topic's Track page) look at direct competitors only: total wants, daily wants, conversion rate, seller count, top-3 concentration, median price, new sellers, new items, per-item want delta, plus the round-over-round change in seller count / median price / total wants.

Legacy per-keyword rules can be migrated from a topic's Track page with “迁成课题规则”: median price, total wants and opportunity score migrate to same-named topic rules (deduplicated against existing rules); supply and want density have no topic equivalent and are skipped while keeping the original rule.

The UI uses red/yellow/green to show the current value's state against the threshold, and alerts include a “suggested action”.

### Product plans (imitated from real items)

The “出方案” page offers three selectable **title + product description** variants, each with a different angle:

| Plan | Angle | Best for |
|---|---|---|
| A | Feature-driven | Buyers who search and compare features |
| B | Pain-point-driven | Buyers scrolling the list |
| C | Price-driven | Buyers comparing prices |

Click one and its title and description fill the editable area, where you can keep editing.

**This copy is not invented by the model from nothing**; real material is extracted from samples first, then the model rewrites it following that material:

```
30 search results
  ↓ filter out irrelevant high-heat items (searching “闲鱼客服” mixes in Weibo memberships and courier vouchers)
6 high-want items in the same category
  ↓ open detail pages for full descriptions (search pages only have 100-150-character summaries; detail pages have 300-1000 characters)
  ↓ extract frequent words, title structures, · bullets under ■ sections, and real length distribution
  ↓ mask competitor names
the model imitates this material
```

**Why not let the model write directly**: we tried, and it copied brand names from sample titles (阿奇索, 鱼小铺) into the copy — those are other people's products, and writing them is false advertising; it also fabricated unsupported promises such as “supports tablets” or “refundable”.

So there are two layers of constraints:

1. The prompt explicitly bans competitor names, comparison-to-competitor phrasing, refund promises and absolute wording
2. The code runs `scanRisky` over the output and marks hits with **⚠ 发布前核对** (verify before publishing) on the plan card

**Copy length is about 200-300 characters.** Samples contain no finer feature descriptions and the plugin does not allow fabrication, so it cannot reach a 600-character spec. To be more specific, add the real features yourself in “商品介绍” (product description) — only you know them.

### “How to write so it sells” on the plan page

The same page has an AI analysis answering “how are these sellable items written”:

- What title structures are used (how many start with 【】, how many use ｜ separators, how many use ✅ bullets)
- Which words recur (with counts)
- The original selling-point sentences sellers keep emphasizing
- **Risky wording it flags itself** (e.g. “永不失效，售出不退” — wording that suppresses refunds)

The analysis also states its sample source: “the most recent N items for this subject (X/Y in the same keyword), sorted by want count”.

**The collector does not return image information**, so this only summarizes title and body copy; it cannot analyze how the main image is shot.

---

## About the data definitions

These are **deliberate honesty, not defects**:

- **Want count ≠ sales volume**: Xianyu does not publish sales; they can only be inferred from next-day item disappearance, and this plugin does not do that inference
- **Supply is the search match count**: includes borderline listings and duplicates; only relative changes are meaningful
- **Price uses sample percentiles**: at most 30 samples, not the full market
- **Browse count only comes from details**: the search API does not return browse counts; the detail API does. Metrics that depend on details (daily wants, conversion rate, listing age, new sellers) are all labelled “detail coverage X / Y”
- **Topic metrics only count direct competitors**: alternative forms get their own card and unjudged items are excluded; with fewer than 10 direct competitors or fewer than 5 with details, metrics are marked “insufficient sample”
- **Opportunity score is pending calibration**: five weighted dimensions (demand strength 30 / demand trend 20 / competition 25 / price room 15 / entry barrier 10); dimensions without data are skipped, and the normalization formula still needs calibration on real topics
- **Delivery method is rule-classified by default**: “remote operation / account or qualification provided / tutorial guidance / other” is decided by keywords in title and body; after clicking “AI 归类交付方式” (AI-classify delivery) on the Analyze page, the model's classification is used instead (cached in `delivery-cache.json`; seller cards are tagged “AI 归类” or “规则归类”), and quoted selling points must appear in the item text
- **Missing want counts are set to 0**: if a whole batch has no parsable “N人想要”, it is marked `wantMissing` to avoid polluting density calculations
- **Images cannot be analysed**: the collector only stores title, price, tags and detail text, with no image information
- **Plan copy is about 200-300 characters**: samples contain no finer feature descriptions and the plugin does not allow fabrication, so it cannot reach 600 characters

### About “not letting the model fabricate”

This has a cost, but it is worth it.

Plan copy generation passes through two filters:

1. The prompt explicitly forbids: copying competitor names, writing “not X, no need for Y” comparisons, promising refunds, absolute wording
2. The code runs `scanRisky`; a hit marks the card with **⚠ 发布前核对**

Because we tested it: without constraints, the model copied competitor names like “阿奇索” and “鱼小铺” from sample titles into the copy,
and rewrote “virtual goods are non-refundable” into “refund you if it doesn't suit you” — which directly conflicts with your own after-sales policy.

**Always verify the concrete features in the copy before publishing** (supported devices, whether it requires a background process, what form delivery takes),
because the model inferred them from similar items, not from your actual product.

---

## Requirements: Node / Python

- Node ≥ 22 (a DSH requirement)
- Python is fetched on demand by `uv`; no separate installation needed

---

## License

MIT

## Disclaimer

This plugin collects publicly visible product listing information for personal product research. **Scraping may be subject to the platform's terms of service; assess the risk yourself and control your frequency.** The plugin does not provide automatic publishing, repricing or delisting.

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)

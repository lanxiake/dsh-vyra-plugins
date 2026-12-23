# dsh-vyra-card-voucher

> DeepSeek Harness plugin: **Card Voucher Manager**. Connects the Kayixin / YunKun card shop (Merchant API 3.0) to Xianyu so a Xianyu order automatically buys the voucher from the card shop, sends the code to the buyer, and confirms delivery — the same pipeline as "Aqiso".

## Features

- **Selection**: pull card-shop goods (with take-home cost, sales count, category, stock status) and filter by keyword / category / price / cost / sales / listing state / type; sells at a markup and shows profit (`price = cost × (1 + rate%) + fixed`).
- **Publishing**: check goods → draft (price + compliance check) → manual "publish" → Xianyu item + auto binding.
- **Compliance**: built-in Xianyu community rules (cracks/plugins/boosting/account-resale/VPN/prohibited goods/off-platform contact/absolute claims). Hard violations block publishing and cannot be bypassed.
- **Auto-delivery**: poll `NOT_SHIP` orders → match binding → `order/create` (idempotent via `outerNumber`) → send card code → confirm; retries, backoff, manual events.
- **Price / profit / sales sync**: card-shop price → preview → apply price on Xianyu (+ price history); profit per order and per item; sales = shop sales + local.
- **Delisting sync**: card-shop delisted or out of stock → Xianyu item offlined.
- **Storage**: everything in `~/.dsh/card-voucher/data.sqlite` (goods / drafts / bindings / orders / price history / sales / events / settings / audit / categories).
- **Panel**: sidebar "卡券管理", six tabs (Selection / Drafts / Listings / Orders / Prices / Settings).
- **AI tools**: `voucher_*` family, write operations require `confirm=true`.

## Dependencies

- Same repo `vyra-xianyu-delivery` plugin installed: reuses its `vendor/worker.py` (login, publish, edit price, offline, send message, confirm).
- Card-shop merchant credentials (`appId` / `appSecret` / API base) — not bundled; enter them in the panel Settings (stored in the local database). The API base defaults to `https://cardshop.im01.cn`.

## Layout

```
index.js              Host: tool registration / RPC routes / polling
views/client.js       Web panel
controllers/          use cases: publisher, fulfill, sync, compliance, tools
models/               data & external: store (SQLite), cardshop (HTTP), worker (py), notify-crypto (AES)
shared/constants.js   single source for constants & pricing formulas
docs/                 REQUIREMENTS / DESIGN / TECH_SPEC / CONVENTIONS / PLAN
prototype/index.html  clickable prototype
test/                 selfcheck.mjs / smoke-live.mjs / live-e2e.mjs
```

## Self-check

```bash
node test/selfcheck.mjs   # -> selfcheck OK
```

## Notes

- Card-shop API `goodsId` == storefront `Gid` (verified) — binding and ordering use `Gid` directly.
- Order callbacks need a public URL; polling is the fallback, callback endpoint is reserved (`/api/card-voucher/notify`, AES-256-ECB decrypt implemented).
- Publishing is a real write: draft + manual confirm by default; tools need `confirm=true`.
- Compliance rules are a word/regex list, not legal advice; hard blocks cannot be downgraded.

## QQ group

Questions, feature ideas, or just to see how others use it: join the QQ group (group 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

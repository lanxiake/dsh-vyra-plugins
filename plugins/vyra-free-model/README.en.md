# Free Model (Vyra Free Model)

[简体中文](README.md) · **English**

Free models that work as soon as you install them. No registration, no API key, no need to know
what a "channel" or "adapter" is — **you can start chatting in two steps or fewer.**

```sh
dsh plugin --profile web add dsh-vyra-free-model
```

---

## Screenshots

![Vyra Free Models screenshot 1](./assets/screenshots/01-models-and-accounts.jpg)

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

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)

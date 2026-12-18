# dsh-vyra-tool-usage-stats · Tool Analysis

[简体中文](README.md) · **English**

**See whether tools are actually being used and where they fail, then hand the evidence to a model to fix it.**

```sh
dsh plugin --profile web add dsh-vyra-tool-usage-stats
```


## What it does

Counts every tool call and **records why each failure happened**. The panel ranks tools, lets you tick the problematic ones, and copies their statistics and failure samples together with an analysis prompt in one click — paste it into the conversation and the model can find the repeat offender and give you a fix.

- **Ranking**: how many times each tool was called, how many times it failed, failure rate, and last-used time
- **Failure reasons**: expand a row's failure count to see the time, error code and error summary of recent failures
- **Multi-select copy**: tick tools → “复制错误日志” (Copy failure log) → paste into the chat input
- **5 time windows**: All / last 30 days / last 7 days / last 3 days / today (the panel opens on “last 3 days”)
- **Export JSON**: download all statistics and failure records for aggregation elsewhere

## Why “copy” instead of the plugin asking a model itself

Earlier versions periodically handed failures to an agent for diagnosis and then let you click “Apply”. That path needed three things to line up: a live session, a configured model, and a set of “when is it worth asking” thresholds (how many new failures, how many days apart).

**Now it just hands you the text.** You are already in a conversation and the model has the context; there is no need to maintain those three numbers.

## Usage

Settings → **工具分析** (Tool Analysis).

1. Choose a **time window** at the top
2. **Tick** the tools you want to inspect below (or click “全选” / Select all)
3. Click **“复制错误日志”** (Copy failure log)
4. Paste into the chat input

The copied text looks like this (the panel and copied prompt are currently in Chinese):

```
请分析下面这些工具调用失败，找出反复出错的原因，并给出具体的修复建议。

统计范围：最近 7 天

## bash
调用 42 次，失败 7 次（16.7%），最后使用 11-18 14:20
最近的失败：
- 11-18 14:19 [BASH_FAILED] command exited with code 1
- 11-18 13:02 [TIMEOUT] command timed out after 30s
```

## Where the data comes from

Subscribes to `session/event` and folds the `tool/call` and `tool/result` records **already present** in the session log — there is no separate capture channel, so the statistics cannot disagree with what actually ran.

Failure reasons come from two sources, and both are required: when a tool **returns** a failure, the text is taken from the model-facing content; when a tool **throws**, it is taken from the event's `error` member. Reading only one path would leave whole classes of failures without a reason.

## Data retention

| Item | Default | Notes |
|---|---|---|
| Daily buckets | 90 days | Older daily buckets are dropped; **cumulative counters are never trimmed** (the cumulative total answers “was this tool ever used at all”) |
| Failure samples | 20 per tool | Newest kept, for expanding and copying |

Both are changed in the plugin configuration:

```yaml
- id: dsh-vyra-tool-usage-stats
  config:
    retainDays: 90
    retainFailures: 20
```

## Boundaries

- **It does not call models, change tools or intercept calls.** It only counts, then hands you the text
- Statistics are derived locally; an unreadable record is backed up and skipped, and never prevents the plugin from loading
- “Today” is bucketed by local calendar date, not a rolling 24 hours

## Installation

In the client, add one of these to Settings → Plugins → Index sources (domestic / overseas):

```
https://ghproxy.net/https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/index.json
```

```
https://lanxiake.github.io/dsh-vyra-plugins/index-github.json
```

Then search for “工具分析” (Tool Analysis) and install. You can also install directly from a terminal:

```sh
dsh plugin --profile web add dsh-vyra-tool-usage-stats
```

## Development

```sh
node scripts/build.mjs            # src/ → lib/
npx tsx tests/check.ts            # all checks (needs a sibling dsh-Veyra checkout)
```

`check.ts` runs the unit tests, then runs four harness checks from the `dsh-Veyra` checkout: the HTTP endpoints, storage validation, session end-to-end, and **boot-timer liveness** (the reason for the last one is in the top comment of `tests/boot-timers.ts` — a timer once called a deleted function, crashing the host 15 seconds after startup while every synchronous check passed).

## QQ group

Questions, feature ideas, or just to see how others use it: join the QQ group (group 1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

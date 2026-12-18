<p align="center">
  <img src="./icon.svg" width="96" alt="Media Studio" />
</p>

<h1 align="center">Media Studio</h1>

<p align="center"><sub>A DeepSeek Harness plugin</sub></p>

[简体中文](README.md) | **English**

> **Capture an idea, research it, write it, review it.**
> Jot down one line and the plugin searches for similar content, then gives you reference articles, a writing plan and a short summary. AI helps you draft, revise and review; the lessons you keep feed the next round of research and writing.
> The assistant panel in the bottom-right corner runs on a **real DSH session**.

## Four pages

| Page | What it does |
| --- | --- |
| **Ideas** | One line, press Enter, saved. Turn on "Research now" to start research as you save. Filter by tag or keyword, find similar ideas. |
| **Works** | One card per piece: references, plan, body and review tabs. The stage (to research, researched, writing, published) can be changed at any time. |
| **Review** | Stats for published works, the best performers, and your lesson library. |
| **Settings** | Who you are, who you write for, style and red lines; how many search terms and which platforms to search; whether web search and Media Desk are available. |

Nothing is required: an idea needs one sentence, a work needs one topic.

## How research works

1. AI splits the topic into 1 to 3 search terms.
2. Agent Reach searches the platforms you picked; results are deduplicated by URL.
3. AI filters out unrelated results.
4. Links you pasted are read.
5. Your similar past works, their review summaries and your lessons are pulled in.
6. AI writes takeaways, angles, an outline, candidate titles, opening hooks and a summary.

A failed step never voids the run: without Agent Reach the search is skipped; if the model fails the references found so far are kept; the page says why. Research interrupted by closing DSH is marked as interrupted and can be re-run.

## Writing and review

- **AI first draft** from the plan, your profile and your lessons.
- **Revise with one instruction**, e.g. "shorter opening".
- **Back to previous version**: every AI change keeps one backup.
- **Review**: views, likes, comments, saves, shares and a one-line summary; AI suggests what to keep and what to avoid, and you pick which go into the lesson library.

## Working with Media Desk

Click "Create writing pack" on the body tab and paste it into a new idea card in Media Desk, keeping the last line's link tag `studio:<work id>`. When it is written there, click "Collect from Media Desk" to bring the title and body back. The plugin only reads Media Desk's data file and never writes to it.

## Agent tools

| Tool | Actions |
| --- | --- |
| `media_studio_inspiration` | `add` (optionally `research: true`), `list` |
| `media_studio_work` | `list`, `get`, `update`, `research`, `add_reference` |
| `media_studio_lesson` | `list`, `add` |

## Upgrading from 0.4.x

- On first start, 0.5.0 migrates old data: old topics become ideas tagged 「旧选题」, old drafts become works, old publish metrics become reviews, and profile facts become lessons. The old rows are left untouched.
- The database format is now v3 and **cannot be opened by 0.4.x again**. Back up `~/.dsh/storages/media_studio.db` before upgrading.
- The leads, teardown, packages, schedule, assets and daily feed pages are gone.

## Development

```bash
cd plugins/vyra-media-studio
npm test
node --test "test/*.test.mjs"
node scripts/build-client.mjs
```

## License

MIT (see [LICENSE](LICENSE)).

## Community

Questions, feature requests, or just curious how others use it? Join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

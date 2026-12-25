[简体中文](README.md) · **English**

<div align="center">
  <img width="140" src="./assets/icon-full.webp" alt="dsh-workflow-lite icon"><br>
  <img width="360" src="./assets/wordmark.png" alt="dsh-workflow-lite">
</div>

<div align="center">

[![npm version](https://img.shields.io/npm/v/@xiaoso/dsh-workflow-lite.svg)](https://www.npmjs.com/package/@xiaoso/dsh-workflow-lite)
[![license](https://img.shields.io/npm/l/@xiaoso/dsh-workflow-lite.svg)](./LICENSE)
[![node](https://img.shields.io/node/v/@xiaoso/dsh-workflow-lite.svg)](https://nodejs.org)
[![DeepSeek Harness 0.2.x](https://img.shields.io/badge/DeepSeek%20Harness-0.2.x-4d6bfe.svg)](https://github.com/deepseek-ai/deepseek-harness)
[![docs](https://img.shields.io/badge/docs-xiaoso456.github.io-3e7ce4.svg)](https://xiaoso456.github.io/dsh-workflow-lite/)

</div>

A soft-workflow plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) built on prompt orchestration: design a flow on a canvas, compile it into a dispatch plan prompt, and let the model execute it. Edges can carry **arbitrary conditions**, supporting sequential, parallel, join, conditional branch, loop, and fallback structures without an extra execution engine.

> **Experimental stage**: features and data formats are still changing, and later versions may include incompatible changes.

**Documentation**: <https://xiaoso456.github.io/dsh-workflow-lite/> — installation, getting started, canvas display, and settings, with screenshots.

## Screenshots

![Workflow Lite screenshot 1](./assets/screenshots/01-workflow-editor.jpg)
![Workflow Lite screenshot 2](./assets/screenshots/02-workflow-blank.jpg)

## Install

Supports DeepSeek Harness 0.2.0, 0.2.1, and 0.2.2, including their preview releases (such as 0.2.2-rc.1).

### Web

Requires Node.js 22 or newer.

```bash
dsh plugin --profile web add @xiaoso/dsh-workflow-lite
dsh web
```

### Desktop

1. Open **Plugins** in the sidebar, click **Add plugin** → **Install third-party plugin**.
2. Enter `@xiaoso/dsh-workflow-lite` and click **Install**.
3. Restart DeepSeek Harness.

After installation, a **Workflow** tab appears at the top of the session page.

## Usage

### Ask the model to create one

Describe the flow in a sentence in the chat, for example:

> Build a workflow: write code first, then review it; if the review fails, go back and fix it, for up to three rounds.

The model creates the workflow and it appears on the canvas. Once it looks right, click **Run** in the top-right corner, or ask the model to run it directly.

### Edit manually

1. Open the **Workflow** tab and create a new workflow.
2. Drag steps from the step library on the left onto the canvas, fill in their prompts, and connect them.
3. Click **Run** in the top-right corner, or ask the model in the chat to run that workflow.

### Track progress

Enable **Record run state** in **Workflow settings**; after that, each run creates a record and the canvas updates with progress. Run records, workflows, and versions are all managed from the **Workflow Center** at the top-left of the canvas.

## Features

| Feature | Description |
|---|---|
| Canvas editing | Drag steps and connections, use pass/fail branches and loops, and tidy the layout in one click |
| Resources | Specify files, folders, URLs, or Skills that a step should read or write |
| Ask before running | Collect necessary information from the user before execution; answers are passed to the model with the plan |
| Collaborative model editing | The model can create and modify workflows directly, with the canvas synced in real time |
| Run state | Execution progress is shown live on the canvas; inspect each step's summary, adjust its state, and notify the model |
| Canvas display (experimental) | Boards, images, documents, logs, tables, and folders appear directly on the canvas and update automatically during execution; outputs from each loop round can be reviewed and compared |
| File preview | Open resources in an instance directly: Markdown, HTML pages (usable as boards updated each round to follow loop outputs), and images; folders are browsed in a two-column view |
| Versioning | Save versions, add notes, compare differences, and switch at any time |
| Import / export | Pack a workflow and selected versions into a `.wflite.zip`, optionally bundling the files and Skills it uses; show where each item will go before importing |
| Export as Skill | Compile a version into a skill (SKILL.md + per-step task descriptions + bundled files and Skills) that works without the plugin; download the zip or install it directly into `~/.agents/skills` on this machine |
| Memory (experimental) | Workflows record working approaches and lessons learned as a skill for later runs to follow; manage and version it on the **Memory** page, and include it in workflow package exports |
| Workflow Center | Manage run records from all sessions, all workflows and versions, and plugin settings in one place |
| Interface | Four light and four dark color themes that follow DSH automatically; Chinese / English |

## Path variables

Paths in resources, memory cards, and the output root can use the following variables; they are replaced with actual locations at execution time:

| Variable | Where to write it | Replaced with |
|---|---|---|
| `{workflow}` | Start of a file or folder path in a resource, e.g. `{workflow}/refs/notes.md` | This workflow's own directory (default `~/.dsh/workflow-lite/assets/<workflow name>/`). The same files are read and written from any workspace, and move with the workflow when it is renamed or exported; when exporting as a Skill it becomes `{skill}/assets` inside the package |
| `{memory}` | The memory card entry, e.g. `{memory}/<memory id>` (written by the plugin; no need to edit) | The plugin's memory library (default `~/.dsh/workflow-lite/memories/`); when exporting as a Skill it becomes `{skill}/memory` inside the package |
| `{instance}` | The output root in **Workflow settings**, e.g. the default `.workflow-lite/runs/{instance}/out` | The instance id of this run, so each run's outputs go in their own place |
| `{skill}` | Start of a package-internal path in the plan when exporting as a Skill, e.g. `{skill}/steps/a.md` | The directory the host provides when loading the Skill; the executor substitutes it, not the plugin |

Older workflows that wrote `{assets}/…` still work; opening the workflow automatically changes it to `{workflow}/…`.

## Experimental features

The features below are still experimental, and their behavior and data formats may change later. Besides workflow memory, this includes **Canvas display** from the feature table above.

### Workflow memory

Lets a workflow record working approaches for later runs, aiming to speed up complex workflows.

- **Usage**: enable it for a step, or drag **Memory** from the **Basics** section of the step library onto the canvas as one shared item for the whole workflow; when adding it, choose an existing memory or create a new one.
- **Content**: a memory is a skill folder whose opening **Quick path** describes the easiest route next time. Steps write lessons into their replies, and the model consolidates them when the workflow ends.
- **Management**: view and version it on the **Memory** page in the Workflow Center; choose whether to include it when exporting.
- **Limits**: concurrent instances editing the same memory are not locked, so the later write overwrites the earlier one; re-exporting and overwriting an installed Skill replaces the memory accumulated in that installed skill.

Memory is just a shortcut configuration. For more complex needs, use **Resources** plus prompts in your own way.

**The effect is still being validated — feedback welcome.** Early experiments repeating the same workflow showed no stable speedup; **Quick path** was added later, and whether it helps needs testing on more real workflows.

## How it works

1. **Design**: arrange steps on the canvas, write the prompt for each step's executor, and describe the flow with branches and loops.
2. **Compile**: the plugin turns the workflow into a dispatch plan prompt that states execution order, loop conditions, and each step's inputs and outputs.
3. **Execute**: the model decides how to carry out the plan (directly, by dispatching sub-agents, or by forming a team) and syncs progress back to the canvas.

The plugin itself contains no execution engine and needs no extra service; scheduling and decisions are handled by the model in the current session.

## License

[MIT](./LICENSE) © xiaoso

## Community group

Questions, feature requests, or just curious how others use it — join the QQ group (group number 1121362543).

![QQ community group QR code, group number 1121362543](./assets/qq-group.png)

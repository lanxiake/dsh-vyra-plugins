# Media Desk

The self-media workbench (自媒体工作台) plugin for DeepSeek Harness. Jot an inspiration, then generate a script or article, title, video cover, illustrations and storyboard frames.

## Agent access

After the plugin is installed, agents get two things automatically:

- a `media_desk` tool — the same business operations the workbench interface uses (state, items, ops, chat, produce, produce_status, produce_regen, produce_save, schedule, insights, style_extract, settings, skills, undo …);
- a runtime skill `media-desk` — describes the workbench workflow (inspiration → production → schedule → review → style/rules) so the model knows how to drive the tool.

Ask the agent things like "turn today's best inspiration into a script", "schedule this post for Friday 8pm on RedNote" or "show last week's numbers per platform". Destructive or paid actions (clear samples, delete, Monid import, settings changes) are confirmed with the user first.

## Notes

- The agent tool and the HTTP routes share one `src/service.js` implementation, so state, undo history and results are identical.
- `media_desk` is registered as an optional capability: a profile without the tools or skills services still runs the workbench UI.

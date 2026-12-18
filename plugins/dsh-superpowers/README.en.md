# @anht3889/dsh-superpowers

[简体中文](README.md) · **English**

DeepSeek Harness profile plugin that mounts [obra Superpowers](https://github.com/obra/superpowers) skills and injects `using-superpowers` methodology guidance at session start.

## What it does

On profile load, this plugin:

1. **Mounts skills** — resolves the Superpowers `skills/` directory and registers an isolated `dsh-skill-filesystem` provider (`providerName: superpowers`, `includeDefaultRoots: false`, `watch: false`) so the agent can load skills with the `skill` tool.
2. **Registers bootstrap** — reads the body of `using-superpowers/SKILL.md` (with YAML frontmatter stripped), appends a short DeepSeek Harness note, and registers it as a durable system-prompt section `superpowers:bootstrap` (order 50). It is present on the first model request rather than injected after session start.
   - The note tells the model to load skills with the `skill` tool, to use bare skill names (e.g. `brainstorming`) and ignore the `superpowers:` provider prefix, and not to assume Claude Code–only tools or hooks exist.
   - If `using-superpowers/SKILL.md` is missing, it logs a warning and skips the bootstrap; skills still mount.

## Install

```sh
npx @deepseek-ai/dsh plugin --profile web add @anht3889/dsh-superpowers
npx @deepseek-ai/dsh plugin --profile headless add @anht3889/dsh-superpowers
```

Requires Node.js `^22.19 || >=24`.

## Where the skills come from

The Superpowers skills are **shipped inside this package**: `vendor/superpowers/skills/` is committed and packed (the `files` list includes `vendor/superpowers/**`) and contains 15 skills:

`brainstorming`, `diagnosing-superpowers`, `dispatching-parallel-agents`, `executing-plans`, `finishing-a-development-branch`, `receiving-code-review`, `requesting-code-review`, `subagent-driven-development`, `systematic-debugging`, `test-driven-development`, `using-git-worktrees`, `using-superpowers`, `verification-before-completion`, `writing-plans`, `writing-skills`.

At runtime the skills root is resolved in this order:

1. this package's `vendor/superpowers/skills` (must be a non-empty directory);
2. otherwise, `skills/` inside an installed `superpowers` npm package (used in local development);
3. otherwise it throws an error listing why each location failed.

This indirection exists because pnpm 11 enables `blockExoticSubdeps` by default: a git-resolved **sub**dependency fails the install with `ERR_PNPM_EXOTIC_SUBDEP`, so a published plugin cannot depend on Superpowers by git URL. Shipping the skills in the tarball also means profile installs need only the npm registry — no `codeload.github.com` access.

Upstream is pinned in a devDependency to an immutable commit:

```json
"superpowers": "github:obra/superpowers#8ca22dba9a94f28898bbce59f2537ff4d87c747d"
```

**Note: in this snapshot `package.json` has no `scripts` field and there is no `prepack` / `vendor:skills` script or `scripts/` directory.** `vendor/superpowers/` is a checked-in snapshot; changing the devDependency does not refresh it. To pick up a newer Superpowers release, sync `vendor/superpowers/` by hand and publish a new plugin version. Consumers upgrade this plugin, not Superpowers directly.

## Configuration

In your profile's Cordis config or patch, optional plugin config:

```yaml
- name: '@anht3889/dsh-superpowers'
  config:
    injectBootstrap: false   # default: true
```

When `injectBootstrap` is `false`, skills still mount but the bootstrap prompt section is skipped. The default `cordis.patch.yml` inserts the `id: dsh-superpowers` row with no config.

## Local development

This snapshot has no build step (no `scripts`, no `lib/types/`, no `src/`). Add the folder directly to a profile:

```sh
dsh plugin --profile <name> add /path/to/dsh-superpowers
```

The profile must be able to resolve the dependencies and peers declared in `package.json`: `@deepseek-ai/schemastery ^3.18.1`, `@deepseek-ai/cordis ^4.0.5-alpha.1`, `@deepseek-ai/dsh-skill-filesystem ^0.2.1-alpha.1`, `@deepseek-ai/dsh-system-prompt ^0.2.1-alpha.1`.

## Do not mount twice

Install this plugin **once** per profile. Do not also copy Superpowers skills into `~/.dsh/skills` or mount a second skill-filesystem provider for the same content — that duplicates skill names and confuses the catalog.

## Known limits

- `package.json` declares `types: lib/types/index.d.ts` and lists `lib/types/**/*.d.ts` in `files`, but this repository snapshot has no `lib/types/` directory and no type build script; type declarations must come from the upstream repository's build output.
- The repository snapshot has no test files; the `typescript` and `vitest` devDependencies have no matching npm scripts.
- The skills directory uses `watch: false`: content does not hot-reload after install; restart DSH after upgrading the plugin.

## License

MIT. The plugin code is under [LICENSE](LICENSE); the vendored Superpowers skills come from obra/superpowers under its MIT license (Copyright (c) 2025 Jesse Vincent), included at `vendor/superpowers/LICENSE`.

## QQ group

Questions, feature ideas, or just to see how others use it: join the QQ group (1121362543).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ group QR code, group 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

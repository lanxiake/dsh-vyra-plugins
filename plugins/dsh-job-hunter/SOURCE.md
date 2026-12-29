# Source

Vendored from <https://github.com/zhuzhuxie/dsh-job-hunter> at commit
`e8b4092505ce14b5488baf15c229ba75d19e564e` (upstream `0.1.0`, MIT; upstream has no tag).
Listed at the author's request in <https://github.com/lanxiake/dsh-vyra-plugins/issues/2>.

- The runnable snapshot is the plugin root: `lib/`, `skills/`, `locale/`, `docs/`,
  `cordis.patch.yml`, `icon.svg`, `README.md` and `LICENSE`.
- `lib/index.js` is upstream's own source and `test/smoke.mjs` is its smoke test.
- The name, code, skill text and locale metadata are unchanged.
- Local additions: `package.json` declares `icon`, exposes `./locale/*.json` and ships
  `SOURCE.md` and `assets/qq-group.png`; `README.md` and `docs/DETAIL.md` carry this
  repository's contact block.

Re-importing upstream later replaces this snapshot wholesale. Reapply the local additions
listed above afterwards.

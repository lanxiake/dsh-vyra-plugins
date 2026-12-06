import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeTheme } from "../src/shared/personalization/theme-model.js";
import { SCORE_THRESHOLD, scoreTheme, suggestPalette } from "../src/shared/personalization/color-score.js";

const PRESETS_DIR = fileURLToPath(new URL("../presets/colors/", import.meta.url));
const THEMES_DIR = fileURLToPath(new URL("../themes/", import.meta.url));

function ids(dir) {
  /* `themes/` no longer exists: all five bundled themes were retired, and git
     drops a directory once its last file goes. Returning an empty list keeps
     this gate working for any theme added later instead of failing on the
     absence of the folder. */
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function load(dir, id) {
  return JSON.parse(readFileSync(join(dir, id, "theme.json"), "utf8"));
}

test("whatever presets ship must be valid and clear the colour gate", () => {
  const presetIds = ids(PRESETS_DIR);
  /*
   * The six bundled presets (cyber-neon / macos-glass / mono / morandi /
   * paper / warm-organic) were removed on request, so this no longer asserts a
   * count. The loop stays so any preset added later is still held to the same
   * contract; an empty directory simply has nothing to check.
   */
  for (const id of presetIds) {
    const result = normalizeTheme(load(PRESETS_DIR, id));
    assert.equal(result.ok, true, `${id}: ${JSON.stringify(result.issues)}`);
    assert.equal(result.theme.id, id, `${id}: id must match its directory`);
    const report = scoreTheme(result.theme);
    assert.equal(report.pass, true, `${id}: score ${report.score} — ${JSON.stringify(report.failures)}`);
    assert.equal(report.sampled, false);
  }
});

test("every bundled theme clears the same gate", () => {
  for (const id of ids(THEMES_DIR)) {
    const result = normalizeTheme(load(THEMES_DIR, id));
    assert.equal(result.ok, true, `${id}: ${JSON.stringify(result.issues)}`);
    const report = scoreTheme(result.theme);
    assert.equal(report.pass, true, `${id}: score ${report.score} — ${JSON.stringify(report.failures)}`);
    assert.ok(report.score >= SCORE_THRESHOLD);
  }
});

test("a preset palette can seed a new theme without re-deriving its colours", () => {
  /*
   * The six bundled presets were retired, so the source palette is inlined.
   * The behaviour under test is unchanged: whatever `vft theme create --from`
   * copies — colours, translucency, coverage — must still produce a theme that
   * clears the gate without re-running the palette derivation.
   */
  const preset = normalizeTheme({
    schema: 1,
    id: "seed-source",
    name: { zh: "种子源", en: "Seed source" },
    colors: {
      light: {
        "--dsw-alias-bg-base": "#F7F5F1",
        "--dsw-alias-bg-layer-1": "#FFFFFF",
        "--dsw-alias-label-primary": "#1F1D1A",
        "--dsw-alias-brand-primary": "#5C5346",
      },
      dark: {
        "--dsw-alias-bg-base": "#0E0D0C",
        "--dsw-alias-bg-layer-1": "#191817",
        "--dsw-alias-label-primary": "#F5F2ED",
        "--dsw-alias-brand-primary": "#C7BCA9",
      },
    },
    translucency: { web: 40, desktop: 70 },
  }).theme;

  const derived = normalizeTheme({
    schema: 1,
    id: "preset-copy",
    name: { zh: "预设副本", en: "Preset copy" },
    colors: preset.colors,
    translucency: preset.translucency,
    coverage: preset.coverage,
  });
  assert.equal(derived.ok, true, JSON.stringify(derived.issues));
  assert.equal(scoreTheme(derived.theme).pass, true);
});

test("suggestion never returns a palette below the gate for a mid-tone seed", () => {
  for (const seed of ["#6D4AFF", "#2F4F45", "#B08968", "#8A9A9E"]) {
    const colors = suggestPalette(seed, { harmony: "analogous" });
    const theme = normalizeTheme({
      schema: 1,
      id: "seed-check",
      name: { zh: "种子", en: "Seed" },
      colors,
    });
    assert.equal(theme.ok, true, `${seed}: ${JSON.stringify(theme.issues)}`);
    assert.equal(scoreTheme(theme.theme).pass, true, `${seed} should pass`);
  }
});
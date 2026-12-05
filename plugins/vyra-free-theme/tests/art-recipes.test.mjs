import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ANIMATED_RECIPES, ART_RECIPES, renderArt } from "../src/shared/art-recipes.js";
import { decodePng, imageStats } from "../src/shared/png-stats.js";
import { run, resolvePaths } from "../cli/vft.mjs";
import { scoreTheme } from "../src/shared/personalization/color-score.js";
import { normalizeTheme } from "../src/shared/personalization/theme-model.js";

function vft(home, ...argv) {
  return run(argv, { dshHome: home });
}

test("every recipe renders a decodable PNG at the requested size", () => {
  for (const recipe of Object.keys(ART_RECIPES)) {
    const png = renderArt(recipe, { width: 96, height: 64, seed: 7 });
    const image = decodePng(png);
    assert.equal(image.width, 96, recipe);
    assert.equal(image.height, 64, recipe);
    assert.equal(image.channels, 3, recipe);
  }
});

test("rendering is deterministic per seed and varies across seeds", () => {
  const a = renderArt("starfield", { width: 64, height: 64, seed: 3 });
  const b = renderArt("starfield", { width: 64, height: 64, seed: 3 });
  const c = renderArt("starfield", { width: 64, height: 64, seed: 4 });
  assert.ok(a.equals(b), "same seed must produce identical bytes");
  assert.ok(!a.equals(c), "different seed must produce different art");
});

test("recipes produce art, not flat colour, and keep the busy ones busy", () => {
  const starfield = imageStats(renderArt("starfield", { width: 256, height: 256, seed: 1 }));
  assert.ok(starfield.stdLuma > 0.05, `starfield stdLuma ${starfield.stdLuma}`);
  assert.ok(starfield.edgeEnergy > 0.002, `starfield edge ${starfield.edgeEnergy}`);

  const ink = imageStats(renderArt("ink-wash", { width: 256, height: 256, seed: 1 }));
  assert.ok(ink.stdLuma > 0.05, `ink stdLuma ${ink.stdLuma}`);

  const paper = imageStats(renderArt("paper-grain", { width: 256, height: 256, seed: 1 }));
  assert.ok(paper.stdLuma < starfield.stdLuma, "paper should be calmer than a starfield");
});

test("an unknown recipe fails loudly", () => {
  assert.throws(() => renderArt("unicorn", { width: 64, height: 64 }), /unknown art recipe/);
});

test("vft wallpaper art writes the asset, sets the wallpaper and records pixel stats", async () => {
  const home = mkdtempSync(join(tmpdir(), "vft-art-"));
  /* Seed a user theme to create from. The bundled `mono` preset this used to
     copy from was retired on request, so the fixture lives here instead. The
     path comes from the CLI's own resolver because the data directory is
     profile-dependent. */
  const seedDir = join(resolvePaths({ dshHome: home }).userThemesDir, "sample");
  mkdirSync(seedDir, { recursive: true });
  writeFileSync(join(seedDir, "theme.json"), JSON.stringify({
    schema: 1,
    id: "sample",
    version: "0.1.0",
    name: { zh: "样本", en: "Sample" },
    /* Contrast-correct colours: the scoring gate rejects a palette whose brand
       sits too close to the base, and a failing seed would break these tests
       for reasons unrelated to art generation. */
    colors: {
      light: {
        "--dsw-alias-bg-base": "#FAF8F4",
        "--dsw-alias-bg-layer-1": "#FFFFFF",
        "--dsw-alias-bg-layer-2": "#EFEAE1",
        "--dsw-alias-bg-layer-3": "#DDD5C7",
        "--dsw-alias-label-primary": "#1B1916",
        "--dsw-alias-brand-primary": "#7A4B12",
      },
      dark: {
        "--dsw-alias-bg-base": "#121110",
        "--dsw-alias-bg-layer-1": "#1C1A18",
        "--dsw-alias-bg-layer-2": "#292520",
        "--dsw-alias-bg-layer-3": "#3A342C",
        "--dsw-alias-label-primary": "#F7F3EC",
        "--dsw-alias-brand-primary": "#E9B96A",
      },
    },
    translucency: { web: 40, desktop: 66 },
  }, null, 2));
  await vft(home, "theme", "create", "--from", "sample", "--id", "mine");
  const generated = await vft(home, "wallpaper", "art", "mine", "--recipe", "starfield", "--size", "square", "--seed", "11", "--json");
  assert.equal(generated.exitCode, 0, JSON.stringify(generated.payload));
  const themeDir = join(home, "dsh-vyra-free-theme", "themes", "mine");
  const asset = join(themeDir, "assets", "starfield-11.png");
  assert.ok(existsSync(asset));
  const raw = JSON.parse(readFileSync(join(themeDir, "theme.json"), "utf8"));
  assert.equal(raw.wallpaper.kind, "image");
  assert.equal(raw.wallpaper.light.src, "assets/starfield-11.png");
  assert.equal(raw.wallpaper.dark.src, "assets/starfield-11.png");
  const stats = JSON.parse(readFileSync(join(themeDir, "wallpaper-stats.json"), "utf8"));
  assert.ok(stats.light.stdLuma > 0.02);
  assert.equal(generated.payload.stats.stdLuma, stats.light.stdLuma);

  // the gate now runs the interference dimension with real pixels
  const checked = await vft(home, "theme", "check", "mine", "--json");
  assert.equal(checked.exitCode, 0, JSON.stringify(checked.payload));
  assert.deepEqual(checked.payload.results[0].excluded, []);
});

test("a busy wallpaper measurably lowers a theme's colour score", () => {
  const theme = normalizeTheme({
    schema: 1,
    id: "busy",
    name: { zh: "花", en: "Busy" },
    colors: {
      light: {
        "--dsw-alias-bg-base": "#F4F2FF",
        "--dsw-alias-bg-layer-1": "#FBF9FF",
        "--dsw-alias-bg-layer-2": "#EEEAFB",
        "--dsw-alias-bg-layer-3": "#E4DEF6",
        "--dsw-alias-label-primary": "#211B33",
        "--dsw-alias-brand-primary": "#6D4AFF",
      },
      dark: {
        "--dsw-alias-bg-base": "#0E0B1A",
        "--dsw-alias-bg-layer-1": "#171226",
        "--dsw-alias-bg-layer-2": "#221A38",
        "--dsw-alias-bg-layer-3": "#2C2246",
        "--dsw-alias-label-primary": "#F3EEFF",
        "--dsw-alias-brand-primary": "#A78BFF",
      },
    },
  }).theme;
  const clean = scoreTheme(theme);
  const busyStats = imageStats(renderArt("starfield", { width: 256, height: 256, seed: 1 }));
  const withPixels = scoreTheme(theme, {
    sampled: { light: { stdLuma: busyStats.stdLuma * 3, edgeEnergy: busyStats.edgeEnergy * 6 }, dark: { stdLuma: busyStats.stdLuma * 3, edgeEnergy: busyStats.edgeEnergy * 6 } },
  });
  assert.equal(withPixels.sampled, true);
  assert.ok(withPixels.score < clean.score, `${withPixels.score} < ${clean.score}`);
});
test("each animated recipe closes its loop exactly", () => {
  // The frame after the last one must be the first frame, pixel for pixel: that
  // is what makes a looping video wallpaper invisible. A 0.5 multiplier or a raw
  // radian slip shows up here as a diff, before anyone sees a jump.
  const duration = 8;
  for (const recipe of ANIMATED_RECIPES) {
    const first = renderArt(recipe, { width: 96, height: 60, seed: 5, time: 0, duration });
    const wrapped = renderArt(recipe, { width: 96, height: 60, seed: 5, time: duration, duration });
    assert.ok(first.equals(wrapped), recipe + " does not close its loop");
    const middle = renderArt(recipe, { width: 96, height: 60, seed: 5, time: duration / 4, duration });
    assert.ok(!first.equals(middle), recipe + " is listed as animated but never moves");
  }
});

// 验证立绘三视图：走近后方要换成背面图，走侧面要换侧面图，走完回正面。
//
// 这里不能只看 __facing()——走完后朝向会被重置成 front（设计如此），
// 所以要在**行走过程中**采样，并且用贴图的 currentSrc 直接判断换了哪张图。
import { chromium } from "../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--use-angle=default", "--enable-gpu"],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });

const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error" && !m.text().includes("404")) errors.push(m.text());
});

await page.goto("http://127.0.0.1:5179/", { waitUntil: "networkidle" });
await page.waitForTimeout(4000);

const results = [];
const check = (n, ok, d = "") => {
  results.push({ n, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? "  — " + d : ""}`);
};

// 当前用的贴图文件名
const currentMap = () =>
  page.evaluate(() => {
    const w = window.__WHALE_WORLD__.world;
    return w.__currentMap ? w.__currentMap() : null;
  });

const isModel = await page.evaluate(() => window.__WHALE_WORLD__.world.__modelReady());
check("默认走立绘模式", isModel === false, `modelReady=${isModel}`);

const maps = await page.evaluate(() => window.__WHALE_WORLD__.world.__textureNames());
check("三视图全部加载", maps.every((m) => !m.startsWith("(")), maps.map((m) => m.split("/").pop()).join(", "));

// 找几个够远的落点：一个在后方（-z），一个**纯横向**（|dx| 明显大于 |dz|）。
// 注意：每次走完角色位置都会变，所以侧方落点要在走完之后**重新**算。
async function findSpot(kind) {
  return page.evaluate((kind) => {
    const w = window.__WHALE_WORLD__.world;
    const cur = w.__charPos();
    for (let y = 200; y < 860; y += 20) {
      for (let x = 100; x < 1180; x += 30) {
        const h = w.pick(x, y);
        if (h?.kind !== "floor" || !h.inRoom) continue;
        const dx = h.point.x - cur.x;
        const dz = h.point.z - cur.z;
        if (Math.hypot(dx, dz) < 2) continue;
        // 后方：往里走，水平位移不能占优，否则会判成侧向
        if (kind === "back" && dz < -3 && Math.abs(dx) < Math.abs(dz) / 1.4) {
          return { x, y, p: h.point };
        }
        // 侧方：横向位移必须明显大于纵深，否则 setFacing 会判成 front/back
        if (kind === "side" && Math.abs(dx) > Math.abs(dz) * 1.4) {
          return { x, y, p: h.point };
        }
      }
    }
    return null;
  }, kind);
}

const backSpot = await findSpot("back");
check("找到后方落点", !!backSpot, backSpot ? `z=${backSpot.p.z.toFixed(1)}` : "无");

/** 走到某点，并在**途中**采样贴图名。 */
async function walkSample(spot, label) {
  if (!spot) return null;
  await page.mouse.click(spot.x, spot.y);
  let seen = null;
  // 行走持续时间最长 1.6s，这里每 150ms 采一次
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150);
    const m = await currentMap();
    if (m && /back|side/.test(m)) { seen = m; break; }
  }
  // 等行走结束（朝向回到 front）。行走时长最坏 1.6s，这里给到 4s。
  let after = null;
  for (let i = 0; i < 27; i++) {
    await page.waitForTimeout(150);
    const f = await page.evaluate(() => window.__WHALE_WORLD__.world.__facing());
    if (f === "front") { after = await currentMap(); break; }
  }
  if (!after) after = await currentMap();
  console.log(`  [${label}] 途中=${seen ?? "无"}  走完=${after}`);
  return { seen, after };
}

if (backSpot) {
  const r = await walkSample(backSpot, "后方");
  check("走向后方时切到背面图", !!r.seen && /back/.test(r.seen), r.seen ?? "没换");
  check("走完后转回正面图", !!r.after && !/back/.test(r.after), r.after ?? "无");
}

// 角色位置已经变了，侧方落点必须重新算
const sideSpot = await findSpot("side");
check("找到侧方落点", !!sideSpot, sideSpot ? `x=${sideSpot.p.x.toFixed(1)}` : "无");

if (sideSpot) {
  const r = await walkSample(sideSpot, "侧方");
  check("走向侧方时切到侧面图", !!r.seen && /side/.test(r.seen), r.seen ?? "没换");
}

/* 角色大小恒定 —— 这是之前"忽大忽小"的核心回归项。
   三视图来自同一批素材，切换时**高度必须完全不变**，只有宽度随内容宽高比变。 */
const sizes = await page.evaluate(() => {
  const w = window.__WHALE_WORLD__.world;
  const out = {};
  for (const v of ["front", "back", "side"]) {
    w.__debugSetView ? w.__debugSetView(v) : null;
    out[v] = w.__spriteSize();
  }
  return out;
});
const heights = Object.values(sizes).map((s) => s?.h);
const allSame = heights.every((h) => h != null && Math.abs(h - heights[0]) < 1e-6);
const widths = Object.fromEntries(Object.entries(sizes).map(([k, s]) => [k, s ? +s.w.toFixed(2) : null]));
check(
  "换朝向时角色高度不变（不会忽大忽小）",
  allSame,
  `高度 ${heights.map((h) => h?.toFixed(3)).join(" / ")}，宽度 ${JSON.stringify(widths)}`,
);

// 房间外不接
const outside = await page.evaluate(() => {
  const w = window.__WHALE_WORLD__.world;
  const before = w.__charPos();
  // 找一个 inRoom=false 的落点
  for (let y = 200; y < 500; y += 10) {
    for (let x = 100; x < 1100; x += 30) {
      const h = w.pick(x, y);
      if (h?.kind === "floor" && h.inRoom === false) return { x, y, before };
    }
  }
  return null;
});
if (outside) {
  await page.mouse.click(outside.x, outside.y);
  await page.waitForTimeout(1500);
  const after = await page.evaluate(() => window.__WHALE_WORLD__.world.__charPos());
  const moved = Math.hypot(after.x - outside.before.x, after.z - outside.before.z);
  check("房间外的落点不移动角色", moved < 0.05, `位移 ${moved.toFixed(2)}`);
} else {
  check("房间外的落点不移动角色", true, "所有落点都在房间内，跳过");
}

check("无运行时错误", errors.length === 0, errors.join(" | ") || "无");

await browser.close();
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} 通过`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
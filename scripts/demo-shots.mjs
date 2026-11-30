// 给用户看的一组演示截图：首屏 / 悬停 / 面板 / 走动 / 招手
import { chromium } from "../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs";

const b = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--use-angle=default", "--enable-gpu"],
});
const p = await b.newPage({ viewport: { width: 1600, height: 950 } });
const dir = "docs/demo";
import { mkdirSync } from "node:fs";
mkdirSync(dir, { recursive: true });

await p.goto("http://127.0.0.1:5179/", { waitUntil: "networkidle" });
await p.waitForTimeout(3500);

// 1) 首屏
await p.screenshot({ path: `${dir}/01-home.png` });

// 2) 悬停「插件市场」
const stall = await p.evaluate(() => window.__WHALE_WORLD__.world.projectStation("stall"));
await p.mouse.move(40, 900);
await p.waitForTimeout(80);
await p.mouse.move(stall.x, stall.y, { steps: 8 });
await p.waitForTimeout(500);
await p.screenshot({ path: `${dir}/02-hover.png` });

// 3) 打开「插件市场」面板
await p.mouse.click(stall.x, stall.y);
await p.waitForTimeout(800);
await p.screenshot({ path: `${dir}/03-panel.png` });
await p.keyboard.press("Escape");
await p.waitForTimeout(300);

// 4) 走到左边
await p.mouse.click(420, 820);
await p.waitForTimeout(500);
await p.screenshot({ path: `${dir}/04-walk.png` });
await p.waitForTimeout(1600);

// 5) 招手（在走路后触发，看抬臂）
await p.evaluate(() => window.__WHALE_WORLD__.world.greet());
await p.waitForTimeout(400);
await p.screenshot({ path: `${dir}/05-wave.png` });

// 6) 点玩偶
await p.waitForTimeout(1200);
const doll = await p.evaluate(() => {
  const w = window.__WHALE_WORLD__.world;
  const pos = w.dollPositions();
  return pos["小工匠"];
});
await p.mouse.click(doll.x, doll.y);
await p.waitForTimeout(700);
await p.screenshot({ path: `${dir}/06-doll.png` });

await b.close();
console.log("完成");
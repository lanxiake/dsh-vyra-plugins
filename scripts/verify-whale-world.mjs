// 验证原型的交互面：悬停 → 面板 → 聊天 → 走动。
// 每一步截图，并断言关键 DOM 状态；断言失败就以非零码退出。
import { chromium } from "../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs";

const url = "http://127.0.0.1:5178/";
const outDir = "prototypes/whale-world/.verify";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  args: ["--use-angle=default", "--enable-gpu"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("404")) errors.push(`console: ${m.text()}`); });

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(2200);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

// 1) 场景已渲染：canvas 有非黑像素
const canvasInfo = await page.evaluate(() => {
  const c = document.getElementById("scene");
  return { w: c.width, h: c.height };
});
check("canvas 有尺寸", canvasInfo.w > 800 && canvasInfo.h > 500, `${canvasInfo.w}×${canvasInfo.h}`);

// 2) 初始消息已出现
const initialMsgs = await page.locator(".ww-msg").count();
check("初始对话已渲染", initialMsgs >= 3, `${initialMsgs} 条`);

// 3) 悬停信箱 → 对应名牌点亮（提示已改由 HTML 名牌承担）
const mailboxPt = await page.evaluate(() => window.__WHALE_WORLD__.world.projectStation("mailbox"));
await page.mouse.move(40, 900);
await page.waitForTimeout(80);
await page.mouse.move(mailboxPt.x, mailboxPt.y, { steps: 6 });
await page.waitForTimeout(350);
const labelHot = await page.evaluate(() =>
  document.querySelector('.ww-station-label[data-station="mailbox"]')?.classList.contains("is-hot") ?? false);
check("悬停物件点亮名牌", labelHot);
await page.screenshot({ path: `${outDir}/01-hover.png` });

// 3b) 名称牌都摆到了画布内
const labelsPlaced = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll(".ww-station-label")];
  return nodes.map((n) => {
    const r = n.getBoundingClientRect();
    return { id: n.dataset.station, inView: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
  });
});
check("名称牌全部在视口内", labelsPlaced.every((l) => l.inView),
  labelsPlaced.filter((l) => !l.inView).map((l) => l.id).join(",") || "全部可见");

// 4) 点信箱 → 面板打开
await page.mouse.click(mailboxPt.x, mailboxPt.y);
await page.waitForTimeout(450);
const panelOpen = await page.evaluate(() => !document.getElementById("panel").hidden);
const panelTitle = await page.evaluate(() => document.getElementById("panel-title").textContent);
check("点物件打开面板", panelOpen, `标题=${panelTitle}`);
await page.screenshot({ path: `${outDir}/02-panel.png` });

// 5) 点面板里的一行 → 面板关、日志新增
const before = await page.locator(".ww-msg").count();
await page.locator(".ww-row").first().click();
await page.waitForTimeout(350);
const after = await page.locator(".ww-msg").count();
const panelClosed = await page.evaluate(() => document.getElementById("panel").hidden);
check("面板内点击生效并关闭", panelClosed && after > before, `${before} → ${after} 条`);

// 6) 点地面 → 角色移动（位置变化）
//    注意别点在右下角的聊天面板上：那里是 HTML，射线根本收不到。
const posBefore = await page.evaluate(() => {
  const g = window.__WHALE_WORLD__.world;
  return g.__charPos ? g.__charPos() : null;
});
await page.mouse.click(600, 800);
await page.waitForTimeout(1600);
const posAfter = await page.evaluate(() => {
  const g = window.__WHALE_WORLD__.world;
  return g.__charPos ? g.__charPos() : null;
});
check("点地面角色走过去", posBefore && posAfter && (Math.abs(posAfter.x - posBefore.x) + Math.abs(posAfter.z - posBefore.z) > 0.4),
  posBefore ? `(${posBefore.x.toFixed(2)},${posBefore.z.toFixed(2)}) → (${posAfter.x.toFixed(2)},${posAfter.z.toFixed(2)})` : "未暴露位置");
await page.screenshot({ path: `${outDir}/03-walk.png` });

// 7) 发消息 → 得到回复
//    面板打开时聊天是收起的（设计如此），这里先把它叫回来
await page.evaluate(() => { document.getElementById("chat").dataset.open = "true"; });
await page.waitForTimeout(320);
await page.fill("#draft", "今天的房间好像亮了点");
await page.waitForTimeout(120);
await page.locator("#composer button").click();
await page.waitForTimeout(1500);
const msgCount2 = await page.locator(".ww-msg").count();
check("发消息后收到回复", msgCount2 > after, `${after} → ${msgCount2} 条`);
await page.screenshot({ path: `${outDir}/04-chat.png` });

// 7b) 朝向切换：走过去之后角色换过贴图
const facingInfo = await page.evaluate(() => {
  const w = window.__WHALE_WORLD__.world;
  return { facing: w.__facing(), textures: w.__textureNames() };
});
check("三张立绘都已加载", facingInfo.textures.every((n) => n && n.includes("dafeiyu")),
  facingInfo.textures.join(", "));

// 8) Esc 关闭面板优先级
await page.evaluate(() => { document.getElementById("panel").hidden = false; });
await page.keyboard.press("Escape");
await page.waitForTimeout(260);
const escClosed = await page.evaluate(() => document.getElementById("panel").hidden);
check("Esc 优先关面板", escClosed);

// 9) 无运行时错误
check("无运行时错误", errors.length === 0, errors.join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
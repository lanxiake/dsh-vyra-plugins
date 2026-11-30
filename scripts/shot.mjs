// 用本机 Chrome 截图原型：Playwright 自带的 chromium 没装，但系统 Chrome 在。
// 只是为了"看一眼"，不是测试基建。
import { chromium } from "../plugins/vyra-free-theme/node_modules/playwright-core/index.mjs";

const url = process.argv[2] ?? "http://127.0.0.1:5178/";
const out = process.argv[3] ?? "shot.png";
const width = Number(process.argv[4] ?? 1600);
const height = Number(process.argv[5] ?? 950);

const browser = await chromium.launch({
  executablePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  args: ["--use-angle=default", "--enable-gpu"],
});
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });

const errors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
});
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(2500);
await page.screenshot({ path: out });
console.log(JSON.stringify({ out, errors }, null, 2));
await browser.close();
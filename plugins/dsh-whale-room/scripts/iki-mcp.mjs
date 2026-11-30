/**
 * iki MCP 客户端 —— 通过 stdio 跟 `@ikijs/mcp` 对话。
 *
 * ## 为什么自己写一个
 *
 * `@ikijs/mcp` 是个标准 MCP 服务器（JSON-RPC over stdio），DSH 这边没有现成的
 * MCP 客户端工具能直接驱动它。而它的工具是整套自动绑定的入口：
 *
 *   view_illustration_grid      → 出带坐标网格的图（我读坐标用）
 *   cut_layers_from_illustration → 按地标把一张图原地切成角色图层
 *   auto_rig_from_layers         → 把图层绑成可渲染的 .iki
 *   render_poses                 → 渲染验证
 *
 * ## 关键约束（来自工具 schema，不是猜的）
 *
 *   · **工具的写入被限制在服务器进程的 cwd 之内**（realpath 校验 + 原子改名），
 *     所以 subprocess 的 cwd 必须是项目根，路径都写相对路径。
 *   · 输出目录**必须预先存在**，工具不会替你建。
 *   · `cut_layers_from_illustration` 不用 ML：每个部件都从**你读出的地标**定位，
 *     读错坐标就会被 `CHECK ... FAIL` 拒掉，并告诉你要挪哪个地标。
 *
 * 用法：
 *   node scripts/iki-mcp.mjs call <tool> '<json args>'
 *   node scripts/iki-mcp.mjs list
 *
 * 例：
 *   node scripts/iki-mcp.mjs call view_illustration_grid \
 *     '{"imagePath":"iki-char/picture.jpg","outputPath":"iki-char/grid/full.png"}'
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const CWD = PLUGIN;   // 工具写入被限制在这里

const MCP_PKG = "@ikijs/mcp@^0.39.1";

/* ───────────────────── JSON-RPC over stdio ───────────────────── */

class IkiClient {
  constructor() {
    this.proc = spawn(
      process.platform === "win32" ? "npx.cmd" : "npx",
      ["-y", MCP_PKG],
      {
        cwd: CWD,
        env: { ...process.env, IKI_PLUGIN: "iki@0.59.8" },
        stdio: ["pipe", "pipe", "pipe"],
        shell: process.platform === "win32",
      },
    );
    this.buf = "";
    this.pending = new Map();
    this.nextId = 1;
    this.stderr = "";

    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buf += chunk;
      let nl;
      while ((nl = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, nl).trim();
        this.buf = this.buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;   // npx 的进度输出混进来，忽略
        }
        const waiter = this.pending.get(msg.id);
        if (waiter) {
          this.pending.delete(msg.id);
          waiter(msg);
        }
      }
    });
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (c) => { this.stderr += c; });
  }

  request(method, params) {
    const id = this.nextId++;
    const frame = { jsonrpc: "2.0", id, method, params };
    this.proc.stdin.write(JSON.stringify(frame) + "\n");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`超时: ${method}（stderr 尾部: ${this.stderr.slice(-400)}）`));
      }, 600_000);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      });
    });
  }

  async init() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "dsh-whale-room", version: "1.0" },
    });
    // 有些实现要求发 notifications/initialized
    this.proc.stdin.write(JSON.stringify({
      jsonrpc: "2.0", method: "notifications/initialized", params: {},
    }) + "\n");
  }

  async listTools() {
    const r = await this.request("tools/list", {});
    return r.tools ?? [];
  }

  async callTool(name, args) {
    const r = await this.request("tools/call", { name, arguments: args });
    // MCP 返回 content: [{type:'text', text:'...'}]
    const texts = (r.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text);
    return { texts, isError: !!r.isError, raw: r };
  }

  close() {
    try { this.proc.kill(); } catch { /* ignore */ }
  }
}

/* ───────────────────── CLI ───────────────────── */

const [cmd, ...rest] = process.argv.slice(2);

if (!cmd) {
  console.error("用法: node scripts/iki-mcp.mjs list | call <tool> '<json>'");
  process.exit(1);
}

const client = new IkiClient();
try {
  await client.init();

  if (cmd === "list") {
    const tools = await client.listTools();
    console.log(`工具 ${tools.length} 个:`);
    for (const t of tools) {
      const first = (t.description ?? "").split(". ")[0].slice(0, 110);
      console.log(`  ${t.name.padEnd(34)} ${first}`);
    }
  } else if (cmd === "call") {
    const tool = rest[0];
    if (!tool) throw new Error("缺工具名");

    /**
     * 参数来源：`@file.json` 或内联 JSON。
     *
     * ⚠ 加 `@file` 是必需的：像 `cut_layers_from_illustration` 的参数里
     * 有几十个地标点，从 PowerShell 传内联 JSON 会被它的引号/转义规则改坏
     * （实测报 `Expected property name or '}' in JSON at position 1`，
     * 而文件里那份 JSON 是好的）。写文件再引用，绕开所有 shell 转义。
     */
    let args = {};
    const argText = rest[1];
    if (argText) {
      if (argText.startsWith("@")) {
        const p = argText.slice(1);
        const abs = p.startsWith("/") || /^[A-Za-z]:/.test(p) ? p : join(process.cwd(), p);
        args = JSON.parse(readFileSync(abs, "utf8"));
      } else {
        args = JSON.parse(argText);
      }
    }

    // 预检查：输出目录是否存在（工具不会替你建）
    for (const key of ["outputDir", "outDir"]) {
      const v = args[key];
      if (typeof v === "string") {
        const abs = join(CWD, v);
        if (!existsSync(abs)) {
          console.error(`[警告] ${key} 不存在: ${abs}（工具会拒绝写入）`);
        }
      }
    }

    console.log(`→ ${tool}`);
    const r = await client.callTool(tool, args);
    if (r.isError) {
      console.error("✗ 工具报错:");
      for (const t of r.texts) console.error(t);
      process.exitCode = 1;
    } else {
      for (const t of r.texts) console.log(t);
    }
  } else {
    throw new Error("未知命令: " + cmd);
  }
} catch (e) {
  console.error("✗ " + e.message);
  process.exitCode = 1;
} finally {
  client.close();
}

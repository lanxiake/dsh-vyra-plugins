import { access, readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

async function readSourceTree(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const chunks = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      chunks.push(await readSourceTree(path));
    } else if (entry.isFile() && /\.m?js$/u.test(entry.name)) {
      chunks.push(await readFile(path, 'utf8'));
    }
  }
  return chunks.join('\n');
}

const required = [
  'lib/index.js',
  'lib/client.js',
  'bin/dsh-im.mjs',
  'cordis.patch.yml',
  'scripts/verify-injected-context.mjs',
  'README.md',
  'README.en.md',
  'PROACTIVE_DELIVERY.md',
  'PROACTIVE_DELIVERY.en.md',
  'THIRD_PARTY_NOTICES.md',
  'plugin-src/client/channels/dingtalk/index.js',
  'plugin-src/client/channels/slack/index.js',
  'plugin-src/client/i18n.js',
  'plugin-src/client/update-panel.js',
  'plugin-src/client/context-enhancement.js',
  'plugin-src/host/update-service.mjs',
  'plugin-src/host/update-runtime.mjs',
  'plugin-src/host/update-rpc.mjs',
  'plugin-src/host/channels/feishu/index.mjs',
  'plugin-src/host/channels/weixin/index.mjs',
  'plugin-src/host/channels/dingtalk/index.mjs',
  'plugin-src/host/channels/qq/index.mjs',
  'plugin-src/host/channels/slack/index.mjs',
  'plugin-src/host/channels/wecom/index.mjs',
  'plugin-src/host/channels/telegram/index.mjs',
  'plugin-src/host/channels/discord/index.mjs',
  'plugin-src/host/channels/whatsapp/index.mjs',
  'plugin-src/host/channels/matrix/index.mjs',
  'plugin-src/client/channels/matrix/index.js',
  'src/channels/feishu/feishu-runtime.mjs',
  'src/channels/weixin/weixin-runtime.mjs',
  'src/channels/dingtalk/dingtalk-runtime.mjs',
  'src/channels/qq/qq-runtime.mjs',
  'src/channels/slack/slack-runtime.mjs',
  'src/channels/wecom/wecom-runtime.mjs',
  'src/channels/telegram/telegram-runtime.mjs',
  'src/channels/telegram/telegram-http.mjs',
  'src/channels/discord/discord-runtime.mjs',
  'src/channels/whatsapp/whatsapp-runtime.mjs',
  'src/channels/whatsapp/whatsapp-web-session.mjs',
  'src/channels/matrix/matrix-runtime.mjs',
  'src/channels/matrix/matrix-api.mjs',
  'src/channels/shared/context-enhancement.mjs',
];
await Promise.all(required.map((path) => access(resolve(root, path))));

const [
  client,
  host,
  patch,
  manifestText,
  lockText,
  hostSource,
  clientEntrySource,
  clientSources,
  executable,
] = await Promise.all([
  readFile(resolve(root, 'lib/client.js'), 'utf8'),
  readFile(resolve(root, 'lib/index.js'), 'utf8'),
  readFile(resolve(root, 'cordis.patch.yml'), 'utf8'),
  readFile(resolve(root, 'package.json'), 'utf8'),
  // The repository installs with pnpm, so package-lock.json is usually absent.
  // Lock-specific checks below are skipped rather than failing on a missing file.
  readFile(resolve(root, 'package-lock.json'), 'utf8').catch(() => ''),
  readFile(resolve(root, 'plugin-src/host/index.mjs'), 'utf8'),
  readFile(resolve(root, 'plugin-src/client/index.js'), 'utf8'),
  readSourceTree(resolve(root, 'plugin-src/client')),
  stat(resolve(root, 'bin/dsh-im.mjs')),
]);
const manifest = JSON.parse(manifestText);
// Without a root lockfile there is nothing to inspect; the npm-era checks
// below then only run when one happens to exist.
const lock = lockText ? JSON.parse(lockText) : null;

// DSH runtime packages use module-local Symbol keys, so a second physical copy breaks Host lookup.
const forbiddenDshDependency = /^@deepseek-ai\/dsh-/;
const dependencySections = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
for (const section of dependencySections) {
  for (const name of Object.keys(manifest[section] ?? {})) {
    if (forbiddenDshDependency.test(name)) {
      throw new Error(
        `${name} must not be declared in ${section}; DSH runtime packages must come from the host`,
      );
    }
  }
}
const bundledDependencies = manifest.bundleDependencies ?? manifest.bundledDependencies ?? [];
if (Array.isArray(bundledDependencies)) {
  for (const name of bundledDependencies) {
    if (forbiddenDshDependency.test(name)) {
      throw new Error(`${name} must not be bundled; DSH runtime packages must come from the host`);
    }
  }
}
const forbiddenDshLockPaths = Object.keys(lock?.packages ?? {}).filter((path) => (
  /(?:^|\/)node_modules\/@deepseek-ai\/dsh-[^/]+(?:\/|$)/.test(path)
));
if (forbiddenDshLockPaths.length > 0) {
  throw new Error(
    `package lock must not install DSH runtime packages: ${forbiddenDshLockPaths.join(', ')}`,
  );
}

// This fork publishes as @lanxiake/dsh-im; the loader id follows the package.
if (!/\bid\s*:\s*["']@lanxiake\/dsh-im["']/u.test(client)) {
  throw new Error('client bundle does not register the dsh-im loader id');
}
const sourceSectionMarkers = [
  /ctx\.slots\.inject\(\s*["']settings\.section["']/u,
  /name\s*:\s*["']settings\.section["']/u,
  /id\s*:\s*["']xmanrui-dsh-im["']/u,
  /order\s*:\s*21\b/u,
  /label\s*:\s*\(\)\s*=>\s*t\(\s*["']IM机器人["']\s*\)/u,
  /locale\s*:\s*IM_LOCALE_NAMESPACE\b/u,
];
const bundleSectionPattern = /name\s*:\s*["']settings\.section["']\s*,\s*id\s*:\s*["']xmanrui-dsh-im["']\s*,\s*order\s*:\s*21\s*,\s*label\s*:\s*\(\)\s*=>\s*[$A-Z_a-z][$\w]*\(\s*["']IM(?:机器人|\\u673A\\u5668\\u4EBA)["']\s*\)\s*,\s*locale\s*:\s*(?:[$A-Z_a-z][$\w]*|["']dsh-im["'])/u;
if (sourceSectionMarkers.some((pattern) => !pattern.test(clientEntrySource))
  || !/IM_LOCALE_NAMESPACE\s*=\s*["']dsh-im["']/u.test(clientSources)
  || !bundleSectionPattern.test(client)) {
  throw new Error('client bundle does not register the localized top-level IM settings section');
}
if ((client.match(/\.slots\.inject\(\s*["']settings\.section["']/gu) ?? []).length !== 1) {
  throw new Error('client bundle must register exactly one top-level settings section');
}
if (client.includes('settings.plugins.tab') || clientSources.includes('settings.plugins.tab')) {
  throw new Error('client source or bundle still contains the legacy Plugins-tab settings entry');
}
// Connections still have no channel-enable toggle. Checkable inputs are owned
// only by the shared context editor, the saved-target Session sync row, the
// email settings, the Telegram thinking-traces block, Feishu panel settings,
// the conversation-directory settings form, and the general Delivery tab.
// The context editor contains one switch template and one mapped field-input
// template; the delivery target adds one ordinary checkbox template; the
// Telegram thinking-traces block adds two ordinary checkbox templates (traces
// and frame numbering). General settings adds one mapped switch template for
// the two Feishu panel preferences. Conversation-directory settings adds one
// switch template reused for the bot override and channel default. The Delivery
// tab adds one ordinary checkbox template mapped over its two switches (mirror
// Web input, deliver model answers).
const contextEditorSource = await readFile(resolve(root, 'plugin-src/client/context-enhancement.js'), 'utf8');
const deliverySettingsSource = await readFile(resolve(root, 'plugin-src/client/delivery-settings.js'), 'utf8');
const emailSettingsSource = await readFile(resolve(root, 'plugin-src/client/channels/email/index.js'), 'utf8');
const thinkingTracesSource = await readFile(resolve(root, 'plugin-src/client/channels/telegram/thinking-traces.js'), 'utf8');
const botGeneralSettingsSource = await readFile(resolve(root, 'plugin-src/client/bot-general-settings.js'), 'utf8');
const conversationDirectorySettingsSource = await readFile(resolve(root, 'plugin-src/client/channels/feishu/conversation-directory-settings.js'), 'utf8');
const deliverySyncSettingsSource = await readFile(
  resolve(root, 'plugin-src/client/delivery-sync-settings.js'),
  'utf8',
);
const otherClientSources = clientSources
  .replace(contextEditorSource, '')
  .replace(deliverySettingsSource, '')
  .replace(emailSettingsSource, '')
  .replace(thinkingTracesSource, '')
  .replace(botGeneralSettingsSource, '')
  .replace(conversationDirectorySettingsSource, '')
  .replace(deliverySyncSettingsSource, '');
if (/role:\s*["']switch|type:\s*["']checkbox/.test(otherClientSources)
  || (deliverySettingsSource.match(/type:\s*["']checkbox["']/g) ?? []).length !== 1
  || /role:\s*["']switch["']/u.test(deliverySettingsSource)
  || (thinkingTracesSource.match(/type:\s*["']checkbox["']/g) ?? []).length !== 2
  || /role:\s*["']switch["']/u.test(thinkingTracesSource)
  || (botGeneralSettingsSource.match(/type:\s*["']checkbox["']/g) ?? []).length !== 1
  || (botGeneralSettingsSource.match(/role:\s*["']switch["']/g) ?? []).length !== 1
  || (conversationDirectorySettingsSource.match(/type:\s*["']checkbox["']/g) ?? []).length !== 1
  || (conversationDirectorySettingsSource.match(/role:\s*["']switch["']/g) ?? []).length !== 1
  || (deliverySyncSettingsSource.match(/type:\s*["']checkbox["']/g) ?? []).length !== 1
  || /role:\s*["']switch["']/u.test(deliverySyncSettingsSource)
  || (client.match(/role:\s*["']switch["']/g) ?? []).length !== 3
  || (client.match(/type:\s*["']checkbox["']/g) ?? []).length !== 8) {
  throw new Error('checkable inputs must be limited to context enhancement, Session sync, email settings, Telegram thinking traces, Feishu panel settings, conversation-directory settings, and the Delivery tab');
}
for (const marker of ['bot.conversation-directory.set', 'bot.conversation-directory.default.set']) {
  if (!host.includes(marker) || !client.includes(marker)) {
    throw new Error(`conversation-directory RPC endpoint missing from Host or Client bundle: ${marker}`);
  }
}
for (const marker of ['bot.context-enhancement.set', '<dsh_im_source>', '<dsh_im_source_guidance>']) {
  if (!host.includes(marker) || !client.includes(marker)) {
    throw new Error(`context-enhancement marker missing from Host or Client bundle: ${marker}`);
  }
}
if (!client.includes('container-type: inline-size')
  || !client.includes('@container (max-width: 680px)')) {
  throw new Error('client bundle does not contain the narrow-panel DingTalk QR layout');
}
for (const marker of ['/feishu', '/weixin', '/dingtalk', '/wecom', '/qq', '/slack', '/telegram', '/discord', '/whatsapp', '/matrix']) {
  if (!host.includes(marker)) {
    throw new Error(`host bundle does not contain the internal ${marker} RPC provider`);
  }
}
for (const marker of ['update.status', 'update.check', 'update.install']) {
  if (!host.includes(marker) || !client.includes(marker)) {
    throw new Error(`update RPC endpoint missing from Host or Client bundle: ${marker}`);
  }
}
if (!host.includes('https://registry.npmjs.org/') || !host.includes('desktopPnpm')
  || !host.includes('profileContext') || !host.includes('packageManager')) {
  throw new Error('host bundle is missing the npm updater or Desktop package-management adapter');
}
for (const marker of ['/session Session ID', 'bindWorkspaceSession', 'session-subagent-unsupported']) {
  if (!host.includes(marker)) {
    throw new Error(`host bundle does not contain the Session binding marker: ${marker}`);
  }
}
if (/@xmanrui\/dsh-(?:feishu|weixin|dingtalk)/.test(host)) {
  throw new Error('host bundle still imports an external channel plugin');
}
if (/@xmanrui\/dsh-(?:feishu|weixin|dingtalk)/.test(
  manifestText + lockText + hostSource + clientSources,
)) {
  throw new Error('source or package metadata still depends on an external channel plugin');
}
if (!patch.includes("name: '@lanxiake/dsh-im'") || /dsh-(?:feishu|weixin|dingtalk)/.test(patch)) {
  throw new Error('bundle patch must activate only dsh-im');
}
for (const name of ['@xmanrui/dsh-feishu', '@xmanrui/dsh-weixin', '@xmanrui/dsh-dingtalk']) {
  if (manifest.dependencies?.[name]) {
    throw new Error(`${name} must not remain an external dependency`);
  }
}
const directDependencies = {
  'dingtalk-stream': '2.1.4',
  '@tencent-connect/qqbot-connector': '1.2.0',
  '@tencent-connect/qqbot-nodejs': '1.0.4',
  '@wecom/aibot-node-sdk': '1.0.7',
  qrcode: '1.5.4',
  undici: '7.30.1',
};
for (const [name, version] of Object.entries(directDependencies)) {
  if (manifest.dependencies?.[name] !== version) {
    throw new Error(`${name} must be a pinned direct dependency at ${version}`);
  }
}
const bundledBuildDependencies = {
  '@larksuiteoapi/node-sdk': '1.73.0',
  '@whiskeysockets/baileys': '7.0.0-rc14',
  'https-proxy-agent': '5.0.1',
};
for (const [name, version] of Object.entries(bundledBuildDependencies)) {
  if (manifest.dependencies?.[name] !== undefined) {
    throw new Error(`${name} must not remain a runtime dependency`);
  }
  if (manifest.devDependencies?.[name] !== version) {
    throw new Error(`${name} must be a pinned build dependency at ${version}`);
  }
}
if (lock && lock.packages?.['node_modules/protobufjs']?.dev !== true) {
  throw new Error('protobufjs must remain build-only in the package lock');
}
if (manifest.bin?.['dsh-im'] !== 'bin/dsh-im.mjs') {
  throw new Error('package manifest must publish the dsh-im executable');
}
// This fork is independent from now on: the version carries the break.
if (manifest.version !== '6.1.0') {
  throw new Error(`package version must be 6.1.0, found ${manifest.version}`);
}
if (manifest.dsh?.compatibility?.dsh !== '0.4.0-rc.1'
  || manifest.dsh.compatibility.dshReleases?.['0.4.0-rc.1'] !== 'compatible') {
  throw new Error('package must declare DSH 0.4.0-rc.1 as its verified compatibility baseline');
}
const clientInjects = manifest.dsh?.client?.inject ?? [];
for (const required of [
  '@deepseek-ai/dsh-api-workspace-controller',
  '@deepseek-ai/dsh-client-connection',
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-layout',
  '@deepseek-ai/dsh-client-ui-slots',
]) {
  if (!clientInjects.includes(required)) {
    throw new Error(`client inject must declare the DSH 0.4 client package ${required}`);
  }
}
if (clientInjects.includes('@deepseek-ai/dsh-client-runtime')) {
  throw new Error('client inject still names the removed @deepseek-ai/dsh-client-runtime package');
}
for (const entry of [
  'scripts/verify-agent-cli.mjs',
  'scripts/verify-session-group.mjs',
  'scripts/verify-modern-harness-api.mjs',
  'scripts/verify-update-runtime.mjs',
  'docs/fork.md',
]) {
  if (!manifest.files?.includes(entry)) throw new Error(`files must include ${entry}`);
}
if (!manifest.files?.includes('scripts/fixtures/agent-cli/*')) {
  throw new Error('files must include the agent-cli fixtures');
}
if (/(?:from\s*|import\s*\(|require\s*\()\s*["'](?:@larksuiteoapi\/node-sdk|@whiskeysockets\/baileys|https-proxy-agent|protobufjs)(?:\/[^"']*)?["']/.test(host)) {
  throw new Error('host bundle must not import a bundled SDK, proxy agent, or protobufjs at runtime');
}
if (!/(?:from\s*|import\s*\()\s*["']undici["']/.test(host)) {
  throw new Error('host bundle must retain undici as an external runtime dependency');
}
if (process.platform !== 'win32' && (executable.mode & 0o111) === 0) {
  throw new Error('dsh-im CLI is not executable');
}
if (/private-bot-token|must-be-rolled-back|DEEPSEEK_API_KEY=/.test(client + host)) {
  throw new Error('built artifacts contain a test or environment secret marker');
}
const { createImHostPlugin } = await import(pathToFileURL(resolve(root, 'lib/index.js')).href);
let deliveryApi;
await createImHostPlugin().apply({
  provide(name, service) {
    if (name === 'dshIm') deliveryApi = service;
  },
  // Inspect the published service without starting channels or opening connections.
  inject() {},
});
if (typeof deliveryApi?.createTarget !== 'function') {
  throw new Error('host bundle must expose dshIm.createTarget; rebuild before publishing');
}
// Contract v2 adds target update/delete; every v1 key must survive intact.
for (const method of [
  'consumeInbound', 'historyChecked', 'replyChecked', 'describeConversation',
  'describeConversationSync', 'describeBot', 'sendChecked', 'send', 'sendFile',
  'listTargets', 'createTarget', 'listBots', 'updateTarget', 'deleteTarget',
]) {
  if (typeof deliveryApi?.[method] !== 'function') {
    throw new Error(`dshIm must expose ${method}`);
  }
}
if (deliveryApi?.contractVersion !== 2) {
  throw new Error(`dshIm contractVersion must be 2, found ${deliveryApi?.contractVersion}`);
}
// The docs must describe the DSH-IM group; they used to promise its absence.
for (const file of ['README.md', 'README.en.md']) {
  const body = await readFile(resolve(root, file), 'utf8');
  if (body.includes('插件不会为该目录创建工作区分组')) {
    throw new Error(`${file} still claims no workspace group is created`);
  }
  if (/creates no workspace group/iu.test(body)) {
    throw new Error(`${file} still claims no workspace group is created`);
  }
  if (!body.includes('DSH-IM')) throw new Error(`${file} must mention the DSH-IM group`);
}

console.log('Verified dsh-im package artifacts.');

import { installGroupHistoryTools } from '../../src/channels/shared/group-history-access.mjs';
import { apply as applyDingtalk } from './channels/dingtalk/index.mjs';
import { apply as applyDiscord } from './channels/discord/index.mjs';
import { apply as applyOffice } from './channels/office/index.mjs';
import { apply as applyFeishu } from './channels/feishu/index.mjs';
import { apply as applyQq } from './channels/qq/index.mjs';
import { apply as applySlack } from './channels/slack/index.mjs';
import { apply as applyTelegram } from './channels/telegram/index.mjs';
import { apply as applyWecom } from './channels/wecom/index.mjs';
import { apply as applyWecomApp } from './channels/wecom-app/index.mjs';
import { apply as applyWeixin } from './channels/weixin/index.mjs';
import { apply as applyWhatsapp } from './channels/whatsapp/index.mjs';
import { apply as applyIMessage } from './channels/imessage/index.mjs';
import { apply as applyEmail } from './channels/email/index.mjs';
import { apply as applyMatrix } from './channels/matrix/index.mjs';
import { installOutboundArtifactTool } from '../../src/channels/shared/semantic/artifact.mjs';
import { installDeliveryTools } from '../../src/channels/shared/delivery-tools.mjs';
import { installDeliverySkill } from './skills.mjs';
import { installHostLanguage } from './host-language.mjs';
import { installHostLanguageRpc } from './host-language-rpc.mjs';
import { installDeliveryRpc } from './delivery-rpc.mjs';
import { installDeliveryHttp } from './delivery-http.mjs';
import { createDeliveryService } from './delivery-service.mjs';
import { createDsBotClient } from './ds-bot-client.mjs';
import { installDsBotQuestionSync } from './ds-bot-question-sync.mjs';
import { installInboundTtlRpc } from './inbound-ttl-rpc.mjs';
import { installDeliverySyncRpc } from './delivery-sync-rpc.mjs';
import { installSidebarSettingsRpc } from './sidebar-settings.mjs';
import { installInjectedContext } from './injected-context.mjs';
import { installSessionSyncCoordinator } from './session-sync-coordinator.mjs';
import { deliverySwitchesOff } from '../../src/channels/shared/delivery-sync-settings.mjs';
import { getDeliverySyncSettingsStore } from '../../src/channels/shared/delivery-sync-settings-store.mjs';
import { installSessionTitlePrefix } from './session-title-prefix.mjs';
import { installSessionGroup } from './session-group.mjs';
import { cordisRoot } from './cordis-root.mjs';
import { harnessPeer, remoteRequest } from './modern-harness-api.mjs';
import { installUpdateRpc } from './update-rpc.mjs';

export const name = 'dsh-im-host';
export const inject = [
  'connection',
  'credentials',
  'typertGateway',
];

function channelConfig(config, name, deliveryService) {
  const channel = {
    ...(config.dshHome ? { dshHome: config.dshHome } : {}),
    ...(config.groupByAgentPreset === undefined ? {} : { groupByAgentPreset: config.groupByAgentPreset }),
    ...config[name],
  };
  const withAuthority = config.rpcAuthority === undefined
    ? channel
    : { ...channel, rpcAuthority: config.rpcAuthority };
  return name === 'office' ? withAuthority : { ...withAuthority, deliveryService };
}
/** Group title for the shared IM directory; `off` keeps the old ungrouped behaviour. */
export const DEFAULT_SESSION_GROUP = 'DSH-IM';

/**
 * Settings the HTTP query route may read and write on an Agent's behalf.
 *
 * Reads are harmless, so every bot setting is exposed. Writes are limited to
 * the alias: a workspace, preset or model change clears or reshapes a bot's
 * Sessions, which belongs to the user's own settings page. Access policy,
 * credentials and bot removal are never reachable here.
 */
function createSettingsPort(workspaceStores) {
  const storeFor = (botId) => {
    for (const workspaces of workspaceStores.values()) {
      if (workspaces?.has?.(botId)) return workspaces;
    }
    return null;
  };  return {
    read(botId) {
      const workspaces = storeFor(botId);
      if (!workspaces) throw Object.assign(new Error('unknown-bot'), { code: 'unknown-bot' });
      return {
        alias: workspaces.aliasFor(botId),
        workspace: workspaces.workspaceFor(botId),
        agentPreset: workspaces.agentPresetFor(botId),
        model: workspaces.modelFor(botId),
        busyMessageMode: workspaces.busyMessageModeFor(botId),
      };
    },
    async write(botId, key, value) {
      const workspaces = storeFor(botId);
      if (!workspaces) throw Object.assign(new Error('unknown-bot'), { code: 'unknown-bot' });
      await workspaces.setAlias(botId, typeof value === 'string' ? value : '', {
        incarnation: workspaces.incarnationFor(botId),
      });
      return { key, value: workspaces.aliasFor(botId) };
    },
  };
}

/**
 * Adapt the Host's typert gateway to the three workspace calls the group needs.
 *
 * `create` and `rename` are plain RPCs, but there is no `workspace.list` RPC:
 * the only way this codebase reads the workspace table is the `workspace.follow`
 * stream's first frame (`modern-harness-api.mjs` does exactly that). Asking for
 * a `list` verb would reject and the group would silently never register.
 * `null` means the Host cannot register a group here, and the caller leaves
 * conversations ungrouped.
 */
function workspacePort(ctx) {
  const gateway = ctx?.typertGateway;
  if (!gateway || typeof gateway.invoke !== 'function' || typeof gateway.stream !== 'function') {
    return null;
  }
  const peer = harnessPeer(ctx);
  const call = (method, payload) => gateway.invoke(
    remoteRequest('workspace', method, { request: payload }, undefined, peer),
  );
  return {
    list: async () => {
      const controller = new AbortController();
      let iterator;
      try {
        const source = await gateway.stream(
          remoteRequest('workspace', 'follow', {}, controller.signal, peer),
        );
        iterator = source[Symbol.asyncIterator]();
        const first = await iterator.next();
        const frame = first.done ? null : first.value;
        if (frame?.type !== 'baseline' || typeof frame.value !== 'object') {
          throw new Error('Harness workspace.follow returned no baseline');
        }
        return Array.isArray(frame.value.items) ? frame.value.items : [];
      } finally {
        controller.abort(new DOMException('Baseline received', 'AbortError'));
        await Promise.resolve(iterator?.return?.()).catch(() => undefined);
      }
    },
    create: async (path) => (await call('create', { path })),
    rename: (workspaceId, title) => call('rename', { workspaceId, title }),
  };
}

export function createImHostPlugin(internals = {}) {
  const startHostLanguage = internals.installHostLanguage ?? installHostLanguage;
  const startHostLanguageRpc = internals.installHostLanguageRpc ?? installHostLanguageRpc;
  const startUpdate = internals.installUpdateRpc ?? installUpdateRpc;
  const startInboundTtl = internals.installInboundTtlRpc ?? installInboundTtlRpc;
  const startDeliverySync = internals.installDeliverySyncRpc ?? installDeliverySyncRpc;
  const startSidebarSettings = internals.installSidebarSettingsRpc ?? installSidebarSettingsRpc;
  const startInjectedContext = internals.installInjectedContext ?? installInjectedContext;
  const startDelivery = internals.installDeliveryRpc ?? installDeliveryRpc;
  const startDeliveryHttp = internals.installDeliveryHttp ?? installDeliveryHttp;
  const startSessionSync = internals.installSessionSyncCoordinator
    ?? installSessionSyncCoordinator;
  const makeDeliveryService = internals.createDeliveryService ?? createDeliveryService;
  const startFeishu = internals.applyFeishu ?? applyFeishu;
  const startWeixin = internals.applyWeixin ?? applyWeixin;
  const startDingtalk = internals.applyDingtalk ?? applyDingtalk;
  const startWecom = internals.applyWecom ?? applyWecom;
  const startWecomApp = internals.applyWecomApp ?? applyWecomApp;
  const startQq = internals.applyQq ?? applyQq;
  const startSlack = internals.applySlack ?? applySlack;
  const startTelegram = internals.applyTelegram ?? applyTelegram;
  const startDiscord = internals.applyDiscord ?? applyDiscord;
  const startOffice = internals.applyOffice ?? applyOffice;
  const startWhatsapp = internals.applyWhatsapp ?? applyWhatsapp;
  const startIMessage = internals.applyIMessage ?? applyIMessage;
  const startEmail = internals.applyEmail ?? applyEmail;
  const startMatrix = internals.applyMatrix ?? applyMatrix;
  const channels = [
    ['feishu', startFeishu],
    ['weixin', startWeixin],
    ['dingtalk', startDingtalk],
    ['wecom', startWecom],
    ['wecomApp', startWecomApp],
    ['qq', startQq],
    ['slack', startSlack],
    ['telegram', startTelegram],
    ['discord', startDiscord],
    ['whatsapp', startWhatsapp],
    ['imessage', startIMessage],
    ['email', startEmail],
    ['matrix', startMatrix],
    ['office', startOffice],
  ];
  return Object.freeze({
    name,
    inject,
    async apply(ctx, config = {}) {
      const unavailableSessionSyncChannels = channels
        .map(([channel]) => channel)
        .filter((channel) => channel !== 'office'
          && config[channel]?.harnessBaseUrl !== undefined);
      const deliveryService = makeDeliveryService({
        unavailableSessionSyncChannels: unavailableSessionSyncChannels.map((channel) => channel === 'wecomApp' ? 'wecom-app' : channel),
        dsBot: createDsBotClient(ctx),
      });
      // Filled in as each channel starts; the HTTP settings route reads it
      // lazily so the route can be registered before the channels exist.
      const workspaceStores = new Map();
      // The delivery switches are the master for everything that follows a Session
      // through its targets: with both off, `listSessionSyncTargets` answers empty,
      // so neither the coordinator nor a channel's own mirror (Feishu card) sends.
      // A settings read failure must not disable delivery, so it falls through.
      if (typeof deliveryService.listSessionSyncTargets === 'function') {
        const rawListSessionSyncTargets = deliveryService.listSessionSyncTargets.bind(deliveryService);
        deliveryService.listSessionSyncTargets = async (sessionId) => {
          try {
            if (deliverySwitchesOff(await getDeliverySyncSettingsStore(config).get())) return [];
          } catch {
            // keep the unwrapped behaviour
          }
          return rawListSessionSyncTargets(sessionId);
        };
      }
      /** Sessions already reported, so the log stays one line per session. */
      const describedSessions = new Set();
      const describeConversationLogged = async (sessionId) => {
        const described = await deliveryService.describeConversation(sessionId);
        if (described && !describedSessions.has(sessionId)) {
          describedSessions.add(sessionId);
          const log = typeof ctx?.logger === 'function' ? ctx.logger(name) : (ctx?.logger ?? console);
          try {
            log?.info?.(`describeConversation session=${sessionId} chat=${described.conversationKey} sender=${described.senderId ?? '-'}`);
          } catch {
            // Logging must never break the lookup.
          }
        }
        return described;
      };
      if (typeof ctx?.provide === 'function') {
        // v2 adds target update and delete. Every v1 key keeps its meaning, so a
        // consumer written against v1 (vyra-xianyu-delivery) is unaffected.
        ctx.provide('dshIm', Object.freeze({
          contractVersion: 2,
          receiptVersion: 1,
          inboundVersion: 1,
          consumeInbound: (botId, options) => deliveryService.consumeInbound(botId, options),
          historyChecked: (botId, route, query, options) => deliveryService.historyChecked(botId, route, query, options),
          replyChecked: (botId, route, text, options) => deliveryService.replyChecked(botId, route, text, options),
          describeConversation: (sessionId) => describeConversationLogged(sessionId),

          // Prompt assembly is synchronous, so a caller that needs the identity
          // before the first step cannot await the async variant.
          describeConversationSync: (sessionId) => deliveryService.describeConversationSync(sessionId),
          describeBot: (botId) => deliveryService.describeBot(botId),
          sendChecked: (botId, targetId, text, options) => deliveryService.sendChecked(botId, targetId, text, options),
          send: (botId, targetId, text, options) => (
            deliveryService.send(botId, targetId, text, options)
          ),
          sendFile: (botId, targetId, file, options) => (
            deliveryService.sendFile(botId, targetId, file, options)
          ),
          listTargets: async (botId) => (await deliveryService.listTargets(botId)).targets,
          createTarget: (botId, target) => deliveryService.createTarget(botId, target),
          updateTarget: (botId, targetId, target) => deliveryService.updateTarget(botId, targetId, target),
          deleteTarget: (botId, targetId) => deliveryService.deleteTarget(botId, targetId),
          listBots: () => deliveryService.listBots(),
        }));
      }
      const activate = async (readyCtx) => {
        await activateChannels(readyCtx, config, deliveryService, workspaceStores);
      };
      if (typeof ctx?.inject === 'function') {
        await ctx.inject(
          ['sessionController', 'workspaceController'],
          activate,
        );
        ctx.inject(['webServer'], (httpCtx) => {
          startDeliveryHttp(httpCtx, deliveryService, {
            dshHome: config.dshHome,
            settings: createSettingsPort(workspaceStores),
          });
        });
        return;
      }
      await activate(ctx);
      if (ctx?.webServer?.register && typeof ctx?.effect === 'function') {
        startDeliveryHttp(ctx, deliveryService, {
          dshHome: config.dshHome,
          settings: createSettingsPort(workspaceStores),
        });
      }
    },
  });

  async function activateChannels(ctx, config, deliveryService, workspaceStores) {
    // Bind the bot message language before any channel connects, so the first
    // command menu a platform stores is already in the interface language.
    const hostLanguage = startHostLanguage(ctx, config);
    await hostLanguage?.ready;
    const startTitlePrefix = (titleCtx) => {
      // The installer owns its cleanup through ctx.effect(). Cordis startup
      // callbacks must not return its controller object as an effect.
      installSessionTitlePrefix(titleCtx, {
        logger: typeof titleCtx?.logger === 'function'
          ? titleCtx.logger('dsh-im:session-title') : (titleCtx?.logger ?? console),
      });
    };
    if (typeof ctx?.inject === 'function') {
      ctx.inject(['sessions'], startTitlePrefix);
    } else if (ctx?.sessions && typeof ctx.on === 'function') {
      startTitlePrefix(ctx);
    }
    if (typeof ctx?.inject === 'function') {
      ctx.inject(['tools', 'systemPrompt'], (artifactCtx) => {
        installOutboundArtifactTool(artifactCtx);
        installGroupHistoryTools(artifactCtx);
        installDeliveryTools(artifactCtx, deliveryService);
      });
    } else {
      installOutboundArtifactTool(ctx);
      installGroupHistoryTools(ctx);
      installDeliveryTools(ctx, deliveryService);
    }
    const logger = typeof ctx?.logger === 'function'
      ? ctx.logger(name)
      : (ctx?.logger ?? console);
    // Register the shared IM directory before any channel creates a Session, so
    // the first conversation already lands in its group instead of 「未分组」.
    // Registration is best-effort and never delays a channel.
    const port = workspacePort(ctx);
    void installSessionGroup(port, {
      ...(config.dshHome ? { dshHome: config.dshHome } : {}),
      title: config.sessionGroup ?? DEFAULT_SESSION_GROUP,
      logger,
      ...(port ? { rename: (workspaceId, title) => port.rename(workspaceId, title) } : {}),
    }).catch((error) => {
      logger.warn?.('[dsh-im] session group registration failed', error);
    });
    const mountSkill = (skillCtx) => {
      installDeliverySkill(skillCtx).catch((error) => {
        logger.warn?.('[dsh-im] failed to mount the delivery skill; the tools still work', error);
      });
    };
    if (typeof ctx?.inject === 'function') {
      ctx.inject(['skills'], mountSkill);
    } else if (ctx?.skills) {
      mountSkill(ctx);
    }
    try {
      startInjectedContext(ctx, { logger });
    } catch (error) {
      logger.error?.('[dsh-im] failed to activate injected-context pairing; prompts keep the inline prefix', error);
    }
    if (ctx?.connection?.fetch) {
      if (hostLanguage) {
        try {
          startHostLanguageRpc(ctx, hostLanguage, config.rpcAuthority);
        } catch (error) {
          logger.error?.('[dsh-im] failed to activate interface language mirroring; continuing with channels', error);
        }
      }
      try {
        startUpdate(ctx, { authority: config.rpcAuthority });
      } catch (error) {
        logger.error?.('[dsh-im] failed to activate update management; continuing with channels', error);
      }
      try {
        startSidebarSettings(ctx, { config });
      } catch (error) {
        logger.error?.('[dsh-im] failed to activate sidebar settings; continuing with channels', error);
      }
      try {
        startInboundTtl(ctx, { config });
        startDeliverySync(ctx, { config });
      } catch (error) {
        logger.error?.('[dsh-im] failed to activate inbound TTL settings; continuing with channels', error);
      }
      try {
        startDelivery(ctx, deliveryService, { authority: config.rpcAuthority });
      } catch (error) {
        logger.error?.('[dsh-im] failed to activate delivery management; continuing with channels', error);
      }
    }
    const failures = [];
    // Each channel mounts its management RPC before awaiting initialization.
    // Start them together so a slow channel cannot leave later routes absent.
    await Promise.all(channels.map(async ([channel, start]) => {
      try {
        await start(ctx, {
          ...channelConfig(config, channel, deliveryService),
          // How a started channel hands its workspace store back to the Host,
          // so the HTTP settings route edits through the same instance.
          onProduction: (production) => {
            if (production?.workspaces) workspaceStores.set(channel, production.workspaces);
          },
        });
      } catch (error) {
        failures.push(error);
        logger.error?.(`[dsh-im] failed to activate ${channel}; continuing with the remaining channels`, error);
      }
    }));
    if (failures.length === channels.length) {
      throw new AggregateError(failures, 'dsh-im failed to activate every channel');
    }
    if (typeof ctx?.on === 'function') {
      try {
        startSessionSync(ctx, deliveryService, {
          logger,
          inputScope: cordisRoot(ctx),
          config,
        });
        installDsBotQuestionSync(ctx, deliveryService, { logger });
      } catch (error) {
        logger.error?.('[dsh-im] failed to activate Session sync; continuing with channels', error);
      }
    }
  }
}

export async function apply(ctx, config = {}) {
  return createImHostPlugin().apply(ctx, config);
}

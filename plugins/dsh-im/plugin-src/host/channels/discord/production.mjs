import { DiscordConfigStore } from '../../../../src/channels/discord/config-store.mjs';
import { DiscordController } from '../../../../src/channels/discord/discord-controller.mjs';
import { HarnessClient } from '../../../../src/channels/shared/harness-client.mjs';
import { DiscordRuntime } from '../../../../src/channels/discord/discord-runtime.mjs';
import { ConversationStateStore } from '../../../../src/channels/shared/conversation-state-store.mjs';
import { createTokenProductionController } from '../shared/production.mjs';

export function createProductionController(ctx, config = {}, internals = {}) {
  return createTokenProductionController(ctx, config, internals, {
    channel: 'discord',
    ConfigStore: DiscordConfigStore,
    StateStore: ConversationStateStore,
    HarnessClient: HarnessClient,
    Controller: DiscordController,
    Runtime: DiscordRuntime,
  });
}

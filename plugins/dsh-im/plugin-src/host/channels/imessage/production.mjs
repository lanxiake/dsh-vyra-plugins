import { IMessageConfigStore } from '../../../../src/channels/imessage/config-store.mjs';
import { IMessageController } from '../../../../src/channels/imessage/controller.mjs';
import { HarnessClient } from '../../../../src/channels/shared/harness-client.mjs';
import { IMessageRuntime } from '../../../../src/channels/imessage/runtime.mjs';
import { ConversationStateStore } from '../../../../src/channels/shared/conversation-state-store.mjs';
import { createTokenProductionController } from '../shared/production.mjs';

export function createProductionController(ctx, config = {}, internals = {}) {
  return createTokenProductionController(ctx, config, internals, {
    channel: 'imessage', ConfigStore: IMessageConfigStore, StateStore: ConversationStateStore,
    HarnessClient: HarnessClient, Controller: IMessageController, Runtime: IMessageRuntime,
  });
}

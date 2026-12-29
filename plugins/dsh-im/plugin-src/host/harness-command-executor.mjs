import { harnessPeer } from './harness-peer.mjs';

/**
 * Adapt the Host's Typert command gateway to the channel Harness client.
 * Programmatic production fixtures may omit the gateway and exercise other assembly paths.
 */
export function createHarnessCommandExecutor(ctx, provided) {
  if (provided !== undefined) {
    if (typeof provided !== 'function') throw new TypeError('commandExecutor must be a function');
    return provided;
  }
  const gateway = ctx?.typertGateway;
  if (!gateway) return undefined;
  if (typeof gateway.invoke !== 'function') {
    throw new TypeError('dsh-im requires a callable ctx.typertGateway');
  }
  const peer = harnessPeer(ctx);
  return async (sessionId, line, options = {}) => {
    const request = {
      namespace: 'commands',
      method: 'execute',
      args: { agentId: sessionId, line, submittedAttachments: [] },
      signal: options.signal,
      ...(peer === undefined ? {} : { peer }),
    };
    const invoke = (args) => gateway.invoke({ ...request, args });
    try {
      return await gateway.invoke(request);
    } catch (error) {
      // DSH 0.4.0 validates the complete argument set before dispatch. Older
      // Host versions take either no attachment argument or `images`; adapt
      // only exact descriptor rejections, so a business failure can never
      // execute a command twice.
      if (error?.name !== 'TypertGatewayError'
        || !['arguments-invalid', 'gateway/arguments-invalid'].includes(error.code)
        || error.endpoint !== 'commands/execute') {
        throw error;
      }
      options.signal?.throwIfAborted();
      if (error.message === 'typert gateway: commands/execute: args fields do not match the descriptor: unexpected "submittedAttachments"') {
        return invoke({ agentId: sessionId, line });
      }
      if (error.message === 'typert gateway: commands/execute: args fields do not match the descriptor: missing "images"; unexpected "submittedAttachments"') {
        return invoke({ agentId: sessionId, line, images: [] });
      }
      throw error;
    }
  };
}

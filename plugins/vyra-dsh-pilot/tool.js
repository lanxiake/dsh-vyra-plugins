const DESCRIPTION = [
  'Drive a real running DeepSeek Harness: create and prompt Sessions, wait for turn results, read session state and events, operate the whole console surface (models, settings, plugins, appearance, UI), call agent teams, inspect background jobs, and relaunch a standalone instance.',
  'Call action=pilot.actions first to list every supported action, whether it mutates anything, and which domains are degraded in this profile.',
  'Authority-changing actions (sandbox mode, permission presets, approvals, credentials) are refused: ask the user to change those in the UI instead.',
].join(' ')

export function createPilotTool(pilot) {
  return {
    name: 'dsh_pilot',
    description: DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', description: 'Action id from action=pilot.actions, e.g. session.prompt.' },
        args: { type: 'object', description: 'Action-specific arguments.', additionalProperties: true },
        confirm: { type: 'boolean', description: 'Required for destructive actions when confirmDestructive is on.' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    // Registration rejects a definition without this (dsh-tools/src/index.ts),
    // which would fail apply() and take the whole plugin down. The schema is
    // deliberately permissive: every action returns an object with a status.
    // No timeoutMs: that field asserts the tool forwards exec.signal, and
    // `execute` here ignores exec.
    output: {
      schema: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(input) {
      // `confirm` is a top-level sibling of `args` on the surface the model
      // sees; the dispatcher reads it off the args object. Merge it across,
      // and only when present: an `undefined` key would make the arguments
      // unserializable, and the pipeline snapshots them before the call.
      const args = { ...(input?.args ?? {}) }
      if (input?.confirm !== undefined) args.confirm = input.confirm
      return pilot.dispatch(input?.action ?? '', args)
    },
  }
}

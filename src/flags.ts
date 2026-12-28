/**
The command-line flags, as meow reads them. `bin.ts` gives the same list to
the launch check, so a yes/no flag such as `--sync` is never taken to need
the word after it.
*/
export const FLAGS = {
  tempo: { type: 'number', shortFlag: 't' },
  look: { type: 'string', shortFlag: 'l' },
  output: { type: 'string' },
  stream: { type: 'string' },
  latency: { type: 'number' },
  midi: { type: 'string' },
  sync: { type: 'boolean', default: false },
  demo: { type: 'boolean', default: false },
  force: { type: 'boolean', default: false },
} as const

/**
What the launch check needs: `render` writes a file, `looks` prints and
`demo` plays without a screen, so all three work in a script.
*/
export const LAUNCH = {
  name: 'tfx',
  plainCommands: ['render', 'looks', 'demo'],
  flags: FLAGS,
} as const

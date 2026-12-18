import { EventEmitter } from 'node:events'
import { stripVTControlCharacters } from 'node:util'
import { render } from 'ink'
import type React from 'react'

/**
Renders a tree in a window of a set size, as a terminal would, for the
tests that check how the screen fits. Returns its latest frame as plain
lines, and a way to type.
*/

class Screen extends EventEmitter {
  isTTY = true
  last = ''
  constructor(
    readonly columns: number,
    readonly rows: number
  ) {
    super()
  }

  write = (frame: string) => {
    this.last = frame
    return true
  }
}

class Keys extends EventEmitter {
  isTTY = true
  private data: string | undefined = undefined
  write = (data: string) => {
    this.data = data
    this.emit('readable')
    this.emit('data', data)
  }

  read = () => {
    const { data } = this
    this.data = undefined
    return data ?? null
  }

  setEncoding() {
    // Nothing to set.
  }

  setRawMode() {
    // Nothing to set.
  }

  resume() {
    // Nothing to resume.
  }

  pause() {
    // Nothing to pause.
  }

  ref() {
    // Nothing to hold.
  }

  unref() {
    // Nothing to let go.
  }
}

export const delay = async (ms = 80) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

export const renderSized = (
  tree: React.ReactElement,
  columns: number,
  rows: number
) => {
  const stdout = new Screen(columns, rows)
  const stdin = new Keys()
  const instance = render(tree, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stderr: new Screen(columns, rows) as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    exitOnCtrlC: false,
    patchConsole: false,
  })
  return {
    lines(): string[] {
      const lines = stripVTControlCharacters(stdout.last).split('\n')
      while (lines.length > 0 && lines.at(-1)!.trim() === '') {
        lines.pop()
      }

      return lines
    },
    frame(): string {
      return this.lines().join('\n')
    },
    async type(...keys: string[]) {
      for (const key of keys) {
        stdin.write(key)
        // eslint-disable-next-line no-await-in-loop -- one key at a time, as typed
        await delay(40)
      }

      await delay()
    },
    unmount() {
      instance.unmount()
    },
  }
}

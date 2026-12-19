import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

/**
Run tfx with no terminal and a config folder of its own, as a script would.
*/
const tfx = (...words: string[]) => {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-cli-'))
  const run = spawnSync(process.execPath, [bin, ...words], {
    encoding: 'utf8',
    env: { ...process.env, TSOUNDKIT_CONFIG_DIR: config },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20_000,
  })
  return {
    status: run.status,
    stdout: run.stdout,
    errors: run.stderr.trim().split('\n').filter(Boolean),
  }
}

test('a flag given twice exits 2 with one line', (t) => {
  const { status, errors } = tfx('-t', '1', '-t', '2')
  t.is(status, 2)
  t.deepEqual(errors, ['--tempo can be given only once'])
})

test('an unknown flag exits 2 with one line', (t) => {
  const { status, errors } = tfx('--nope')
  t.is(status, 2)
  t.deepEqual(errors, ['Unknown flag --nope. Run tfx --help'])
})

test('an unknown flag is named before the missing terminal', (t) => {
  const { status, errors } = tfx('looks', '--nope')
  t.is(status, 2)
  t.deepEqual(errors, ['Unknown flag --nope. Run tfx --help'])
})

test('--help anywhere prints the help, with the settings it takes', (t) => {
  const { status, stdout } = tfx('-t', '120', '--help')
  t.is(status, 0)
  t.regex(stdout, /"playerBuffer"/v)
  t.regex(stdout, /"keys"/v)
  t.regex(stdout, /Keys: app/v)
})

test('the hub needs a terminal, and says so after the flags', (t) => {
  const { status, errors } = tfx('--look', 'Dub')
  t.is(status, 1)
  t.deepEqual(errors, ['tfx needs an interactive terminal'])
})

test('looks still runs in a script', (t) => {
  const { status, stdout } = tfx('looks')
  t.is(status, 0)
  t.regex(stdout, /^1 {2}Dry/v)
})

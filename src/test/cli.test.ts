import { fileURLToPath } from 'node:url'
import { runCli } from '@gfargo/tsoundkit/testing'
import test from 'ava'

const bin = fileURLToPath(new URL('../bin.js', import.meta.url))

/**
Run tfx with no terminal and a home folder of its own, as a script would.
*/
const tfx = (...words: string[]) => {
  const run = runCli(bin, words)
  return {
    status: run.code,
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

test('a blank --midi is turned down before the missing terminal', (t) => {
  const { status, errors } = tfx('--midi', '')
  t.is(status, 1)
  t.deepEqual(errors, [
    '--midi must be auto, off or part of a MIDI device name',
  ])
})

test('the --midi entry in --help shows a part, for tMusic to read', (t) => {
  const { stdout } = tfx('--help')
  const lines = stdout.split('\n').map((line) => line.trim())
  const from = lines.findIndex((line) => line.startsWith('--midi'))
  const length = lines
    .slice(from + 1)
    .findIndex((line) => line.startsWith('--'))
  t.regex(lines.slice(from, from + 1 + length).join(' '), /auto:knobs/v)
})

test('a part of a device that --midi doesn’t know is turned down', (t) => {
  const { status, errors } = tfx('--midi', 'auto:dials')
  t.is(status, 1)
  t.regex(errors[0]!, /--midi can only listen to keys, pads, knobs/v)
})

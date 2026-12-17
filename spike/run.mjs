// Phase 0 spike: how much later does a note sound when an app's audio goes
// through a hub process instead of straight to its own player?
//
//   node spike/run.mjs              the full matrix (about 3 minutes)
//   node spike/run.mjs --quick      one short run of each condition
//
// Each condition starts a hub and three apps (four stems, one, one, as
// tBand, tBass and tDrums would send) as separate processes on this
// machine, runs them for a while and reads every block's timestamps.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { percentile } from './common.mjs'

const { values } = parseArgs({
  options: {
    quick: { type: 'boolean', default: false },
    only: { type: 'string' },
    json: { type: 'string' },
  },
})

const here = path.dirname(new URL(import.meta.url).pathname)
const SECONDS = values.quick ? 8 : 20
const MEASURE_LEAD = 100
const APPS = [
  { stems: 4 }, // tBand
  { stems: 1 }, // tBass
  { stems: 1 }, // tDrums
]

const CONDITIONS = [
  { name: 'idle', load: 'light', stall: 'none', worker: false },
  { name: 'busy', load: 'heavy', stall: 'none', worker: false },
  { name: 'busy + redraws', load: 'heavy', stall: 'light', worker: false },
  { name: 'busy + long stalls', load: 'heavy', stall: 'heavy', worker: false },
  {
    name: 'busy + redraws, hub worker',
    load: 'heavy',
    stall: 'light',
    worker: 'hub',
  },
  {
    name: 'busy + long stalls, hub worker',
    load: 'heavy',
    stall: 'heavy',
    worker: 'hub',
  },
  {
    name: 'busy + redraws, all workers',
    load: 'heavy',
    stall: 'light',
    worker: true,
  },
  {
    name: 'busy + long stalls, all workers',
    load: 'heavy',
    stall: 'heavy',
    worker: true,
  },
]

const run = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit' })
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${args[0]} exited ${code}`))
    )
  })

const waitFor = async (file) => {
  for (let tries = 0; tries < 200; tries++) {
    if (fs.existsSync(file)) {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  throw new Error(`no socket at ${file}`)
}

const once = async (condition, { producerLead, hubLead }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-spike-'))
  const socket = path.join(dir, 'fx.sock')
  const out = path.join(dir, 'hub.json')
  const shared = ['--load', condition.load, '--stall', condition.stall]
  // `worker: 'hub'` renders only the hub off the main thread; true, all.
  const hubArgs = condition.worker ? ['--worker'] : []
  const appArgs = condition.worker === true ? ['--worker'] : []

  const hub = run([
    path.join(here, 'hub.mjs'),
    '--socket',
    socket,
    '--hub-lead',
    String(hubLead),
    '--seconds',
    String(SECONDS + 1.5),
    '--out',
    out,
    ...shared,
    ...hubArgs,
  ])
  await waitFor(socket)
  const apps = APPS.map((app, index) =>
    run([
      path.join(here, 'producer.mjs'),
      '--socket',
      socket,
      '--app',
      String(index),
      '--lead',
      String(producerLead),
      '--stems',
      String(app.stems),
      '--seconds',
      String(SECONDS),
      ...shared,
      ...appArgs,
    ])
  )
  await Promise.all([hub, ...apps])
  const result = JSON.parse(fs.readFileSync(out, 'utf8'))
  fs.rmSync(dir, { recursive: true, force: true })
  return result
}

const round = (value) => Math.round(value * 10) / 10

/**
From one run at a generous lead, work out the smallest leads that would
have played every block on time:

- direct: today, each app writes to its own player. It needs a lead that
  covers the time from a block's lead-time to its write: the pump wait and
  any stall.
- through: the app's lead must cover the same plus the trip to the hub,
  and the hub needs its own lead to cover its pump gaps and stalls.
*/
const analyse = (result, producerLead) => {
  const transport = result.blocks.map((b) => b.arrivedMs - b.sentMs)
  // How long after "lead before it is heard" each block was written / arrived.
  const writeDelay = result.blocks.map(
    (b) => b.sentMs - (b.stampMs - producerLead)
  )
  const arriveDelay = result.blocks.map(
    (b) => b.arrivedMs - (b.stampMs - producerLead)
  )
  const appLead = Math.max(...arriveDelay)
  const hubLead = Math.max(...result.pumpGaps)
  const directLead = Math.max(...writeDelay)
  return {
    blocks: result.blocks.length,
    transportP50: round(percentile(transport, 50)),
    transportP99: round(percentile(transport, 99)),
    transportMax: round(Math.max(...transport)),
    directLead: round(directLead),
    appLead: round(appLead),
    appLeadP999: round(percentile(arriveDelay, 99.9)),
    hubLead: round(hubLead),
    through: round(appLead + hubLead),
    added: round(appLead + hubLead - directLead),
  }
}

const conditions = values.only
  ? CONDITIONS.filter((c) => c.name.includes(values.only))
  : CONDITIONS
const rows = []
for (const condition of conditions) {
  process.stderr.write(`measuring: ${condition.name}\n`)
  const result = await once(condition, {
    producerLead: MEASURE_LEAD,
    hubLead: MEASURE_LEAD,
  })
  const numbers = analyse(result, MEASURE_LEAD)
  // Check the estimate: run again at the leads it asks for, rounded up to
  // whole 5 ms steps, and count blocks that missed.
  const appLead = Math.ceil((numbers.appLead + 1) / 5) * 5
  const hubLead = Math.ceil((numbers.hubLead + 1) / 5) * 5
  process.stderr.write(
    `checking: ${condition.name} at app ${appLead} ms + hub ${hubLead} ms\n`
  )
  // The app stamps blocks to be heard its own share plus the hub's lead later.
  const check = await once(condition, {
    producerLead: appLead + hubLead,
    hubLead,
  })
  rows.push({
    condition: condition.name,
    ...numbers,
    checkAppLead: appLead,
    checkHubLead: hubLead,
    checkLate: check.late,
    checkChecks: check.checks,
  })
}

console.log(
  `\n${os.cpus()[0]?.model} x${os.cpus().length}, ${os.platform()} ${os.release()}, Node ${process.version}, ${SECONDS} s a run\n`
)
console.table(
  rows.map((row) => ({
    condition: row.condition,
    'trip p50/p99/max ms': `${row.transportP50} / ${row.transportP99} / ${row.transportMax}`,
    'direct lead ms': row.directLead,
    'app + hub lead ms': `${row.appLead} + ${row.hubLead}`,
    'through ms': row.through,
    'added ms': row.added,
    'late at check': `${row.checkLate}/${row.checkChecks}`,
  }))
)
if (values.json) {
  fs.writeFileSync(values.json, JSON.stringify(rows, null, 2))
}

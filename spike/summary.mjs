// Put several runs of the spike side by side: for each condition, the
// largest added delay any run measured, and the leads that cover it.
//
//   node spike/run.mjs --json results-1.json   (as many times as you like)
//   node spike/summary.mjs results-*.json
import fs from 'node:fs'

const files = process.argv.slice(2)
if (files.length === 0) {
  console.error('Give it the --json files from spike/run.mjs')
  process.exit(1)
}

const byCondition = new Map()
for (const file of files) {
  for (const row of JSON.parse(fs.readFileSync(file, 'utf8'))) {
    const rows = byCondition.get(row.condition) ?? []
    rows.push(row)
    byCondition.set(row.condition, rows)
  }
}

const range = (rows, key) => {
  const values = rows.map((row) => row[key])
  const low = Math.min(...values)
  const high = Math.max(...values)
  return low === high ? `${high}` : `${low} to ${high}`
}

console.log(`${files.length} runs\n`)
console.table(
  [...byCondition].map(([condition, rows]) => ({
    condition,
    'trip p99 ms': range(rows, 'transportP99'),
    'direct lead ms': range(rows, 'directLead'),
    'through lead ms': range(rows, 'through'),
    'added ms': range(rows, 'added'),
    'late at check': rows
      .map((row) => `${row.checkLate}/${row.checkChecks}`)
      .join(', '),
  }))
)

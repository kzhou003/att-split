// Parser check against your own AT&T PDFs. Bills are personal, so they are never in the repo:
//   ATT_BILLS_DIR="/path/to/bills" npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseAttBill, cents } from '../server/parse.mjs'

test('cents', () => {
  assert.equal(cents('-$1,299.99'), -129999)
  assert.equal(cents('-'), 0)
})

const dir = process.env.ATT_BILLS_DIR
test('every bill in ATT_BILLS_DIR parses and passes all cross-checks', { skip: !dir && 'set ATT_BILLS_DIR to run' }, async () => {
  const files = fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f))
  assert.ok(files.length, 'no PDFs found')
  for (const f of files) {
    const b = await parseAttBill(fs.readFileSync(path.join(dir, f)))
    const bad = b.checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`)
    assert.deepEqual(bad, [], `${f}`)
    assert.ok(b.lines.length > 0, f)
  }
})

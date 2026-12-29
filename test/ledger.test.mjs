// Ledger math on made-up data (no personal information in this repo).
import test from 'node:test'
import assert from 'node:assert/strict'
import * as L from '../src/ledger.js'

const line = (number, charge, activity = 0) => ({ number, user: 'X', total: charge, activity, recurring: charge - activity, adjustmentTotal: 0, charge, items: [] })
const bill = (issueDate, lines) => ({ id: issueDate.slice(0, 7), issueDate, lines, totalServices: lines.reduce((s, l) => s + l.total, 0), ok: true, checks: [] })

const ledger = () => ({
  members: [
    { id: 'a', name: 'Alice Example', lines: ['5550100001', '5550100002'], collect: true },
    { id: 'b', name: 'Bob Example', lines: ['5550100003'], collect: true },
  ],
  settings: { startDate: '2026-01-15', perLineMonthly: 4200, opening: { 5550100001: 24600, 5550100002: 24600, 5550100003: 24600 } },
  bills: {
    '2026-01': bill('2026-01-21', [line('5550100001', 4170), line('5550100002', 4170), line('5550100003', 4590)]),
    '2025-12': bill('2025-12-21', [line('5550100001', 9999), line('5550100002', 9999), line('5550100003', 9999)]), // before start
    '2026-02': bill('2026-02-21', [line('5550100001', 16800, 12000), line('5550100002', 4170), line('5550100003', 4591)]),
  },
  payments: [
    { id: 'p0', memberId: 'b', date: '2026-01-15', amount: 50000, files: [] }, // on start date: already in opening
    { id: 'p1', memberId: 'a', date: '2026-03-01', amount: 10000, allocations: { 5550100001: 7000, 5550100002: 3000 }, files: [] },
    { id: 'p2', memberId: 'b', date: '2026-03-02', amount: 5000, files: [] }, // single line: implicit allocation
  ],
  statements: [],
})

test('only bills after the start date count, opening balance applies', () => {
  const l = ledger()
  assert.equal(L.countedBills(l).length, 2)
  assert.equal(L.lineBalance(l, '5550100001'), 24600 - 4170 - 16800 + 7000)
  assert.equal(L.lineBalance(l, '5550100002'), 24600 - 4170 - 4170 + 3000)
  assert.equal(L.lineBalance(l, '5550100003'), 24600 - 4590 - 4591 + 5000)
})

test('member balance is the sum of its lines', () => {
  const l = ledger()
  assert.equal(L.memberBalance(l, l.members[0]), L.lineBalance(l, '5550100001') + L.lineBalance(l, '5550100002'))
})

test('timeline running balance ends at the line balance, opening first', () => {
  const t = L.lineTimeline(ledger(), '5550100001')
  assert.equal(t[0].kind, 'opening')
  assert.equal(t.at(-1).balance, L.lineBalance(ledger(), '5550100001'))
})

test('prepay request per line: owed + months x rate, never negative', () => {
  const l = ledger()
  const pr = L.prepayRows(l, l.members[0], 6)
  for (const r of pr.lines) assert.equal(r.request, Math.max(0, 6 * 4200 - r.balance))
  assert.equal(pr.request, pr.lines.reduce((s, r) => s + r.request, 0))
  assert.equal(L.requestAmount(30000, 4200, 6), 0)
})

test('explainLine terms add up to the balance', () => {
  const x = L.explainLine(ledger(), '5550100001')
  assert.equal(x.opening - x.billTotal + x.paymentTotal, x.balance)
  assert.equal(x.recurringTotal + x.oneTimeTotal + x.adjustmentTotal, x.billTotal)
  assert.equal(x.oneTimeTotal, 12000)
})

test('no start date: every bill counts and there is no opening entry', () => {
  const l = ledger()
  l.settings = { perLineMonthly: 4200 }
  assert.equal(L.countedBills(l).length, 3)
  assert.equal(L.lineTimeline(l, '5550100003')[0].kind !== 'opening', true)
})

test('splitCents keeps every cent', () => {
  for (const [total, w] of [[100001, { a: 59344, b: 33456 }], [1, { a: 1, b: 1 }], [99999, null]]) {
    const parts = L.splitCents(total, ['a', 'b', ...(w ? [] : ['c'])], w)
    assert.equal(Object.values(parts).reduce((x, y) => x + y, 0), total)
  }
})

test('parseMoney', () => {
  assert.equal(L.parseMoney('$1,234.5'), 123450)
  assert.equal(L.parseMoney('-0.07'), -7)
  assert.equal(L.parseMoney('12.345'), null)
})

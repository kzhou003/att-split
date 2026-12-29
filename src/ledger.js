// Pure ledger math for the AT&T split app. All money is integer cents.
//
// Balances are kept per phone line. Each line starts from an opening balance on settings.startDate;
// only bills issued after that date and transfers dated after it count.
// balance = opening + transfers allocated to the line − bill charges; positive = prepaid, negative = owed.

export const DEFAULT_SETTINGS = { startDate: '', perLineMonthly: 4200, opening: {}, openingNote: '', openingNoteEn: '' }

export const settingsOf = (ledger) => ({ ...DEFAULT_SETTINGS, ...(ledger.settings || {}) })

export const fmt = (c, { sign = false } = {}) => {
  if (c == null || Number.isNaN(c)) return '—'
  const s = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${c < 0 ? '−' : sign && c > 0 ? '+' : ''}$${s}`
}

export const phone = (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`
export const tail = (d) => d.slice(-4)

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const prettyDate = (iso) => {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return `${MON[m - 1]} ${d}, ${y}`
}
export const billLabel = (b) => {
  const [y, m] = b.issueDate.split('-').map(Number)
  return `${y} 年 ${m} 月账单`
}
export const billLabelEn = (b) => {
  const [y, m] = b.issueDate.split('-').map(Number)
  return `${MON[m - 1]} ${y} bill`
}

export const sortedBills = (ledger) => Object.values(ledger.bills || {}).sort((a, b) => a.issueDate.localeCompare(b.issueDate))
export const isCounted = (ledger, bill) => !settingsOf(ledger).startDate || bill.issueDate > settingsOf(ledger).startDate
export const countedBills = (ledger) => sortedBills(ledger).filter((b) => isCounted(ledger, b))

/** every tracked line: [{ number, member }] in member order */
export const allLines = (ledger) => ledger.members.flatMap((m) => m.lines.map((number) => ({ number, member: m })))
export const ownerOf = (ledger, number) => ledger.members.find((m) => m.lines.includes(number)) || null

/** line numbers that appear on counted bills but belong to nobody */
export const unassignedLines = (ledger) => {
  const out = new Set()
  for (const b of countedBills(ledger)) for (const l of b.lines) if (!ownerOf(ledger, l.number)) out.add(l.number)
  return [...out]
}

/** how much of a transfer goes to each line (older single-line records have no allocations) */
export const allocationsOf = (ledger, p) => {
  if (p.allocations && Object.keys(p.allocations).length) return p.allocations
  const m = ledger.members.find((x) => x.id === p.memberId)
  return m && m.lines.length === 1 ? { [m.lines[0]]: p.amount } : {}
}

/** chronological entries with running balance for one line */
export const lineTimeline = (ledger, number) => {
  const st = settingsOf(ledger)
  const entries = st.startDate ? [{ kind: 'opening', date: st.startDate, amount: st.opening[number] || 0, note: st.openingNote }] : []
  for (const b of countedBills(ledger)) {
    const l = b.lines.find((x) => x.number === number)
    if (l) entries.push({ kind: 'bill', date: b.issueDate, amount: -l.charge, bill: b, line: l })
  }
  for (const p of ledger.payments) {
    if (st.startDate && p.date <= st.startDate) continue
    const a = allocationsOf(ledger, p)[number]
    if (a) entries.push({ kind: 'payment', date: p.date, amount: a, payment: p })
  }
  // same day: opening, then transfers, then bills
  const order = { opening: 0, payment: 1, bill: 2 }
  entries.sort((a, b) => a.date.localeCompare(b.date) || order[a.kind] - order[b.kind])
  let bal = 0
  for (const e of entries) e.balance = bal += e.amount
  return entries
}

export const lineBalance = (ledger, number) => {
  const t = lineTimeline(ledger, number)
  return t.length ? t[t.length - 1].balance : 0
}

export const memberBalance = (ledger, member) => member.lines.reduce((s, n) => s + lineBalance(ledger, n), 0)

/** amount to request so the line is prepaid for `months` future bills at the flat monthly rate */
export const requestAmount = (balance, monthly, months) => Math.max(0, months * monthly - balance)

export const prepayRows = (ledger, member, months) => {
  const monthly = settingsOf(ledger).perLineMonthly
  const lines = member.lines.map((number) => {
    const balance = lineBalance(ledger, number)
    return { number, balance, monthly, months, request: requestAmount(balance, monthly, months) }
  })
  return { lines, balance: lines.reduce((s, l) => s + l.balance, 0), request: lines.reduce((s, l) => s + l.request, 0) }
}

export const lastPayment = (ledger, memberId) =>
  ledger.payments.filter((p) => p.memberId === memberId).sort((a, b) => b.date.localeCompare(a.date))[0] || null

/** received toward a statement line: allocations to that line dated on/after `from` and before `to` */
export const receivedBetween = (ledger, number, from, to) =>
  ledger.payments
    .filter((p) => p.date >= from && (!to || p.date < to))
    .reduce((s, p) => s + (allocationsOf(ledger, p)[number] || 0), 0)

/** "$12.34" / "12.34" / "1,234.5" -> cents, or null */
export const parseMoney = (v) => {
  const s = String(v ?? '').replace(/[$,\s]/g, '')
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null
  const [d, c = ''] = s.replace('-', '').split('.')
  const n = Number(d) * 100 + Number((c + '00').slice(0, 2))
  return s.startsWith('-') ? -n : n
}

/** split cents across lines: proportional to weights (or evenly), remainder cents to the first lines */
export const splitCents = (total, lines, weights) => {
  const w = lines.map((n) => Math.max(0, (weights && weights[n]) || 0))
  const sum = w.reduce((a, b) => a + b, 0)
  const parts = lines.map((_, i) => Math.floor((total * (sum ? w[i] : 1)) / (sum || lines.length)))
  let rest = total - parts.reduce((a, b) => a + b, 0)
  for (let i = 0; rest > 0; i = (i + 1) % parts.length, rest--) parts[i] += 1
  return Object.fromEntries(lines.map((n, i) => [n, parts[i]]))
}

/** one-time items on a line, grouped: [{ desc, unit, count, dates, total }] */
export const oneTimeGroups = (line) => {
  const groups = []
  for (const i of line.items.filter((x) => x.section === 'Activity since last bill' && x.amount)) {
    const g = groups.find((x) => x.desc === i.desc && x.unit === i.amount)
    if (g) {
      g.count += 1
      if (i.date) g.dates.push(i.date)
    } else groups.push({ desc: i.desc, unit: i.amount, count: 1, dates: i.date ? [i.date] : [] })
  }
  return groups.map((g) => ({ ...g, total: g.unit * g.count }))
}

/** everything needed to explain how a line got to its balance */
export const explainLine = (ledger, number, asOf = null) => {
  const t = lineTimeline(ledger, number).filter((e) => !asOf || e.date <= asOf)
  const opening = t.find((e) => e.kind === 'opening')?.amount || 0
  const bills = t
    .filter((e) => e.kind === 'bill')
    .map((e) => ({
      bill: e.bill,
      recurring: e.line.recurring,
      oneTime: e.line.activity,
      adjustment: e.line.adjustmentTotal,
      charge: e.line.charge,
      groups: oneTimeGroups(e.line),
      balance: e.balance,
    }))
  const payments = t.filter((e) => e.kind === 'payment').map((e) => ({ payment: e.payment, amount: e.amount, balance: e.balance }))
  const sum = (xs, k) => xs.reduce((s, x) => s + x[k], 0)
  return {
    number,
    startDate: settingsOf(ledger).startDate,
    opening,
    bills,
    payments,
    billTotal: sum(bills, 'charge'),
    recurringTotal: sum(bills, 'recurring'),
    oneTimeTotal: sum(bills, 'oneTime'),
    adjustmentTotal: sum(bills, 'adjustment'),
    paymentTotal: sum(payments, 'amount'),
    balance: t.length ? t[t.length - 1].balance : 0,
  }
}

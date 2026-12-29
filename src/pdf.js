// Build a per-person PDF statement (English; jsPDF's built-in fonts have no CJK glyphs).
import { fmt, phone, prettyDate, billLabelEn, lineTimeline, settingsOf, countedBills, requestAmount, explainLine } from './ledger.js'

const ascii = (t) => (t && /^[\x20-\x7E]*$/.test(t) ? t : '')

/** one-time items on a line, grouped: "International Day Pass x 10 ($120.00)" */
const oneTimeText = (line) => {
  const groups = []
  for (const i of line.items.filter((x) => x.section === 'Activity since last bill' && x.amount)) {
    const g = groups.find((x) => x.desc === i.desc && x.unit === i.amount)
    if (g) g.count += 1
    else groups.push({ desc: i.desc, unit: i.amount, count: 1 })
  }
  return groups.map((g) => `${g.desc}${g.count > 1 ? ` x ${g.count}` : ''} ${fmt(g.unit * g.count)}`).join('; ')
}

const money = (c) => fmt(c).replace('−', '-')

/**
 * @param ledger
 * @param member
 * @param opts { months, asOf (YYYY-MM-DD, entries after it are left out), rows (saved statement rows, optional), url }
 */
export async function downloadStatementPdf(ledger, member, { months, asOf, rows }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const st = settingsOf(ledger)
  const bills = countedBills(ledger).filter((b) => b.issueDate <= asOf)
  const lastBill = bills[bills.length - 1]
  const navy = [0, 51, 102]
  const W = doc.internal.pageSize.getWidth()
  let y = 54

  doc.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...navy)
  doc.text('AT&T family plan - statement', 40, y)
  y += 22
  doc.setFont('helvetica', 'normal').setFontSize(11).setTextColor(40)
  doc.text(`For: ${member.name}   ·   Lines: ${member.lines.map(phone).join(', ')}`, 40, y)
  y += 16
  doc.setTextColor(110)
  doc.text(`Prepared ${prettyDate(asOf)}   ·   Includes bills through ${lastBill ? prettyDate(lastBill.issueDate) : '-'}${st.startDate ? `   ·   Tracking since ${prettyDate(st.startDate)}` : ''}`, 40, y)
  y += 14

  // summary per line
  const lines = member.lines.map((number) => {
    const t = lineTimeline(ledger, number).filter((e) => e.date <= asOf)
    const opening = t.find((e) => e.kind === 'opening')?.amount || 0
    const billed = -t.filter((e) => e.kind === 'bill').reduce((s, e) => s + e.amount, 0)
    const paid = t.filter((e) => e.kind === 'payment').reduce((s, e) => s + e.amount, 0)
    const saved = rows?.find((r) => r.line === number)
    const balance = saved ? saved.balance : t.length ? t[t.length - 1].balance : 0
    const monthly = saved ? saved.monthly : st.perLineMonthly
    const request = saved ? saved.request : requestAmount(balance, monthly, months)
    return { number, t, opening, billed, paid, balance, monthly, request }
  })
  const total = (k) => lines.reduce((s, l) => s + l[k], 0)

  autoTable(doc, {
    startY: y + 6,
    head: [['Line', st.startDate ? `Start (${prettyDate(st.startDate)})` : 'Start', 'Bills since', 'Transfers since', 'Balance now', `Next ${months} mo`, 'To transfer']],
    body: [
      ...lines.map((l) => [phone(l.number), money(l.opening), money(-l.billed), money(l.paid), money(l.balance), `${months} x ${money(l.monthly)}`, money(l.request)]),
      ...(lines.length > 1 ? [['Total', money(total('opening')), money(-total('billed')), money(total('paid')), money(total('balance')), money(months * total('monthly')), money(total('request'))]] : []),
    ],
    styles: { fontSize: 9.5, cellPadding: 5 },
    headStyles: { fillColor: navy, fontSize: 8.5 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' }, 5: { halign: 'right' }, 6: { halign: 'right', fontStyle: 'bold' } },
    didParseCell: (d) => {
      if (d.section === 'body' && lines.length > 1 && d.row.index === lines.length) d.cell.styles.fontStyle = 'bold'
    },
  })
  y = doc.lastAutoTable.finalY + 26

  const due = total('request')
  doc.setFillColor(238, 244, 255).roundedRect(40, y - 16, W - 80, 46, 6, 6, 'F')
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...navy)
  doc.text(due > 0 ? `Please transfer: ${money(due)}` : 'No transfer needed this time', 54, y + 4)
  doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(90)
  const bal = total('balance')
  doc.text(
    `${bal < 0 ? `Balance owed ${money(-bal)}` : `Prepaid balance ${money(bal)}`}. Prepay ${months} months at ${money(st.perLineMonthly)} per line per month${lines.length > 1 ? ', calculated per line' : ''}.`,
    54,
    y + 20
  )
  y += 50

  // detail per line
  for (const l of lines) {
    if (y > 640) {
      doc.addPage()
      y = 54
    }
    doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(...navy)
    doc.text(`Line ${phone(l.number)} - how the balance is calculated`, 40, y)
    const x = explainLine(ledger, l.number, asOf)
    const parts = [
      `Start ${money(x.opening)}`,
      `- bills ${money(x.billTotal)} (monthly ${money(x.recurringTotal)}${x.oneTimeTotal ? ` + one-time ${money(x.oneTimeTotal)}` : ''}${x.adjustmentTotal ? ` + adjustments ${money(x.adjustmentTotal)}` : ''})`,
      `+ transfers ${money(x.paymentTotal)}`,
      `= ${x.balance < 0 ? `owed ${money(-x.balance)}` : `prepaid ${money(x.balance)}`}`,
    ]
    doc.setFillColor(246, 248, 251).roundedRect(40, y + 7, W - 80, 24, 4, 4, 'F')
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(40)
    doc.text(parts.join('  '), 50, y + 23)
    y += 30
    autoTable(doc, {
      startY: y + 8,
      head: [['Date', 'Item', 'Amount', 'Balance']],
      body: l.t.map((e) => [
        e.date,
        e.kind === 'opening'
          ? `Starting balance${ascii(st.openingNoteEn) ? ` - ${ascii(st.openingNoteEn)}` : ` (after transfers on ${prettyDate(st.startDate)})`}`
          : e.kind === 'bill'
          ? `${billLabelEn(e.bill)}${e.line.activity ? ` - includes one-time: ${oneTimeText(e.line)}` : ''}${e.line.adjustmentTotal ? ` - adjustment ${money(e.line.adjustmentTotal)}` : ''}`
          : `Transfer received${ascii(e.payment.note) ? ` - ${ascii(e.payment.note)}` : ''}${e.payment.amount !== e.amount ? ` (${money(e.amount)} of ${money(e.payment.amount)})` : ''}`,
        e.kind === 'opening' ? money(e.amount) : (e.amount > 0 ? '+' : '') + money(e.amount),
        money(e.balance),
      ]),
      styles: { fontSize: 9, cellPadding: 4.5 },
      headStyles: { fillColor: [230, 236, 245], textColor: 40 },
      columnStyles: { 0: { cellWidth: 70 }, 2: { halign: 'right', cellWidth: 72 }, 3: { halign: 'right', cellWidth: 72, fontStyle: 'bold' } },
    })
    y = doc.lastAutoTable.finalY + 26
  }

  // footer on every page
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(130)
    doc.text(
      `Negative balance = owed, positive = prepaid. Original AT&T bills and transfer screenshots available on request.   ·   Page ${p}/${pages}`,
      40,
      doc.internal.pageSize.getHeight() - 24
    )
  }
  doc.save(`ATT-statement-${member.name.replace(/\s+/g, '-')}-${asOf}.pdf`)
}

import * as React from 'react'
import * as s from './att.module.css'
import { fmt, phone, prettyDate, billLabel, explainLine, ownerOf, settingsOf } from './ledger.js'

const shortMonth = (b) => `${Number(b.issueDate.slice(5, 7))} 月`

/** plain-language summary of a line's balance */
export function sentence(x) {
  const n = x.bills.length
  const parts = [x.startDate ? `${prettyDate(x.startDate)} 预存了 ${fmt(x.opening)}。` : '']
  if (n) {
    parts.push(`之后 ${n} 期账单（${shortMonth(x.bills[0].bill)}–${shortMonth(x.bills[n - 1].bill)}）一共 ${fmt(x.billTotal)}`)
    const sub = [`正常月费 ${fmt(x.recurringTotal)}`]
    if (x.oneTimeTotal) sub.push(`国际漫游等一次性费用 ${fmt(x.oneTimeTotal)}`)
    if (x.adjustmentTotal) sub.push(`抵扣 ${fmt(x.adjustmentTotal)}`)
    parts.push(`，其中${sub.join('，')}。`)
  }
  parts.push(x.paymentTotal ? `期间收到转账 ${fmt(x.paymentTotal)}。` : '期间还没有收到转账。')
  parts.push(x.balance < 0 ? `所以现在欠 ${fmt(-x.balance)}。` : x.balance > 0 ? `所以现在还有预存余额 ${fmt(x.balance)}。` : '所以现在刚好结清。')
  return parts.join('')
}

export default function Explain({ ledger, number, onClose, onHistory }) {
  const x = explainLine(ledger, number)
  const owner = ownerOf(ledger, number)
  const st = settingsOf(ledger)
  const owed = x.balance < 0
  return (
    <>
      <div className={s.exHead}>
        <div>
          <div className={s.muted}>{owner?.name} · {phone(number)}</div>
          <h3 style={{ margin: '2px 0 0' }}>
            {owed ? '为什么欠 ' : x.balance > 0 ? '预存余额 ' : '已结清 '}
            <span className={owed ? s.neg : s.pos}>{fmt(Math.abs(x.balance))}</span>
            {owed ? '？' : ''}
          </h3>
        </div>
        <button className={s.link} onClick={onClose} aria-label="关闭" style={{ textDecoration: 'none', fontSize: 20 }}>✕</button>
      </div>

      <p className={s.exSentence}>{sentence(x)}</p>

      {/* the arithmetic, one line per term */}
      <div className={s.exCalc}>
        <div className={s.exRow}>
          <span>期初预存 <span className={s.muted}>{prettyDate(x.startDate)}</span></span>
          <span className={s.pos}>+{fmt(x.opening)}</span>
        </div>
        <div className={s.exRow}>
          <span>{x.bills.length} 期账单</span>
          <span>−{fmt(x.billTotal)}</span>
        </div>
        <div className={`${s.exRow} ${s.exSub}`}>
          <span>正常月费</span>
          <span>−{fmt(x.recurringTotal)}</span>
        </div>
        {x.oneTimeTotal !== 0 && (
          <div className={`${s.exRow} ${s.exSub}`}>
            <span className={s.exHot}>一次性费用（国际漫游等）</span>
            <span className={s.exHot}>−{fmt(x.oneTimeTotal)}</span>
          </div>
        )}
        {x.adjustmentTotal !== 0 && (
          <div className={`${s.exRow} ${s.exSub}`}>
            <span>抵扣</span>
            <span>{fmt(x.adjustmentTotal)}</span>
          </div>
        )}
        <div className={s.exRow}>
          <span>收到转账 {x.payments.length > 0 && <span className={s.muted}>{x.payments.length} 笔</span>}</span>
          <span className={x.paymentTotal ? s.pos : undefined}>+{fmt(x.paymentTotal)}</span>
        </div>
        <div className={`${s.exRow} ${s.exTotal}`}>
          <span>{owed ? '现在欠' : '现在余额'}</span>
          <span className={owed ? s.neg : s.pos}>{fmt(Math.abs(x.balance))}</span>
        </div>
      </div>

      {/* month by month */}
      <h4 className={s.exH4}>逐月看</h4>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>日期</th>
              <th className={s.num}>月费</th>
              <th className={s.num}>一次性</th>
              <th className={`${s.num} ${s.hideSm}`}>本期</th>
              <th className={s.num}>之后余额</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{x.startDate}<div className={s.muted}>期初预存</div></td>
              <td colSpan={2} className={`${s.num} ${s.pos}`}>+{fmt(x.opening)}</td>
              <td className={s.hideSm} />
              <td className={`${s.num} ${s.pos}`}>{fmt(x.opening)}</td>
            </tr>
            {mergeByDate(x).map((r, i) =>
              r.kind === 'bill' ? (
                <tr key={i}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {r.b.bill.issueDate}
                    <div className={`${s.muted} ${s.hideSm}`}>{billLabel(r.b.bill)}</div>
                  </td>
                  <td className={s.num}>{fmt(r.b.recurring)}</td>
                  <td className={`${s.num} ${r.b.oneTime ? s.exHot : s.muted}`}>{r.b.oneTime ? fmt(r.b.oneTime) : '—'}</td>
                  <td className={`${s.num} ${s.hideSm}`}>−{fmt(r.b.charge)}</td>
                  <td className={`${s.num} ${s.strong} ${r.b.balance < 0 ? s.neg : s.pos}`}>{fmt(r.b.balance)}</td>
                </tr>
              ) : (
                <tr key={i}>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.p.payment.date}<div className={s.muted}>收到转账</div></td>
                  <td colSpan={2} className={`${s.num} ${s.pos}`}>+{fmt(r.p.amount)}</td>
                  <td className={s.hideSm} />
                  <td className={`${s.num} ${s.strong} ${r.p.balance < 0 ? s.neg : s.pos}`}>{fmt(r.p.balance)}</td>
                </tr>
              )
            )}
          </tbody>
        </table>
      </div>

      {x.oneTimeTotal !== 0 && (
        <>
          <h4 className={s.exH4}>一次性费用是什么</h4>
          <ul className={s.itemList}>
            {x.bills
              .filter((b) => b.groups.length)
              .flatMap((b) =>
                b.groups.map((g, k) => (
                  <li key={`${b.bill.id}-${k}`}>
                    <span>
                      <span className={s.muted}>{shortMonth(b.bill)}账单 · </span>
                      {g.desc}
                      {g.count > 1 && ` × ${g.count}`}
                      {g.dates.length > 0 && <span className={s.muted}>（{g.dates.join('、')}）</span>}
                    </span>
                    <span className={s.exHot} style={{ whiteSpace: 'nowrap' }}>{fmt(g.total)}</span>
                  </li>
                ))
              )}
          </ul>
        </>
      )}

      <p className={s.muted} style={{ marginTop: 14 }}>
        {x.startDate && <>期初的 {fmt(x.opening)} 是 {prettyDate(x.startDate)} 结清之前的费用后预存的金额。</>}每期账单在出账日计入。现在每条线每月按 {fmt(st.perLineMonthly)} 预收。
      </p>
      <div className={s.modalFoot}>
        {onHistory && <button className={s.ghost} onClick={onHistory}>看完整收支明细</button>}
        <button className={s.btn} onClick={onClose}>知道了</button>
      </div>
    </>
  )
}

/** bills and transfers in date order (transfers first on the same day) */
function mergeByDate(x) {
  const rows = [
    ...x.bills.map((b) => ({ kind: 'bill', date: b.bill.issueDate, b })),
    ...x.payments.map((p) => ({ kind: 'payment', date: p.payment.date, p })),
  ]
  return rows.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'payment' ? -1 : 1))
}

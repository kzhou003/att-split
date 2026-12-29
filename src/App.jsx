import * as React from 'react'
import * as s from './att.module.css'
import {
  fmt,
  phone,
  tail,
  prettyDate,
  billLabel,
  sortedBills,
  countedBills,
  isCounted,
  settingsOf,
  allLines,
  ownerOf,
  lineTimeline,
  lineBalance,
  memberBalance,
  prepayRows,
  receivedBetween,
  lastPayment,
  allocationsOf,
  unassignedLines,
} from './ledger'
import { BillUpload, PaymentForm, MembersForm, SettingsForm } from './forms.jsx'
import Explain from './Explain.jsx'

const API = '/api'
export const fileUrl = (key, download) => `${API}/file?key=${encodeURIComponent(key)}${download ? '&download=1' : ''}`

export async function api(path, { method = 'GET', body, form } = {}) {
  const res = await fetch(`${API}/${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: form || (body ? JSON.stringify(body) : undefined),
  })
  let data = {}
  try {
    data = await res.json()
  } catch {}
  if (!res.ok) throw Object.assign(new Error(data.error || `请求失败（${res.status}）`), { status: res.status })
  return data
}

export const tone = (c) => (c > 0 ? s.pos : c < 0 ? s.neg : s.zero)
const balanceWords = (c) => (c > 0 ? '预存余额' : c < 0 ? '待付' : '已结清')
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const PAGE_SIZE = 12

async function downloadPdf(ledger, member, opts) {
  const { downloadStatementPdf } = await import('./pdf.js')
  await downloadStatementPdf(ledger, member, opts)
}

// ---------------------------------------------------------------------------

export default function AttApp() {
  const [state, setState] = React.useState({ status: 'loading' })
  const [modal, setModal] = React.useState(null)
  const [viewer, setViewer] = React.useState(null)

  const load = React.useCallback(async () => {
    try {
      const { ledger } = await api('ledger')
      setState({ status: 'ready', ledger })
    } catch (e) {
      setState({ status: 'error', error: e.message })
    }
  }, [])
  React.useEffect(() => {
    load()
  }, [load])

  const update = (ledger) => setState((st) => ({ ...st, ledger }))

  if (state.status === 'loading') return <div className={s.app}><p className={s.muted}>加载中…</p></div>
  if (state.status === 'error')
    return (
      <div className={s.app}>
        <p className={s.error}>{state.error}</p>
        <button className={s.ghost} onClick={load}>重试</button>
      </div>
    )

  const { ledger } = state
  const close = () => setModal(null)

  return (
    <div className={s.app}>
      <Main ledger={ledger} admin setModal={setModal} onChange={update} setViewer={setViewer} />
      {modal === 'bills' && <Modal onClose={close}><BillUpload ledger={ledger} onSaved={update} onClose={close} /></Modal>}
      {modal?.payment !== undefined && <Modal onClose={close}><PaymentForm ledger={ledger} payment={modal.payment} onSaved={update} onClose={close} /></Modal>}
      {modal === 'members' && <Modal onClose={close}><MembersForm ledger={ledger} onSaved={update} onClose={close} /></Modal>}
      {modal === 'settings' && <Modal onClose={close}><SettingsForm ledger={ledger} onSaved={update} onClose={close} /></Modal>}
      {modal?.explain && (
        <Modal onClose={close}>
          <Explain ledger={ledger} number={modal.explain} onClose={close} onHistory={modal.onHistory ? () => { close(); modal.onHistory() } : null} />
        </Modal>
      )}
      {viewer && (
        <div className={s.viewer} onClick={() => setViewer(null)} role="presentation">
          <img src={viewer} alt="转账截图" />
        </div>
      )}
    </div>
  )
}

export function Modal({ children, onClose }) {
  React.useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className={s.backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="presentation">
      <div className={s.modal} role="dialog">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------

const PAGES = [
  ['overview', '概览'],
  ['history', '收支明细'],
  ['bills', '账单'],
  ['payments', '转账'],
  ['statements', '收款单'],
  ['settings', '设置'],
]

function usePage() {
  const read = () => {
    const h = typeof window !== 'undefined' ? window.location.hash.replace('#', '').split('/')[0] : ''
    return PAGES.some(([k]) => k === h) ? h : 'overview'
  }
  const [page, setPage] = React.useState(read)
  React.useEffect(() => {
    const on = () => setPage(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (k, sub) => {
    window.location.hash = sub ? `${k}/${sub}` : k
    window.scrollTo({ top: 0 })
  }
  return [page, go]
}

function Main({ ledger, admin, setModal, onChange, setViewer }) {
  const bills = countedBills(ledger)
  const last = bills[bills.length - 1]
  const st = settingsOf(ledger)
  const [page, go] = usePage()
  const [lineSel, setLineSel] = React.useState(allLines(ledger).find((l) => l.member.collect)?.number)
  const orphan = unassignedLines(ledger)

  return (
    <>
      <div className={s.head}>
        <div>
          <h2>AT&T 账单分摊</h2>
          <div className={s.sub}>
            {st.startDate ? `${prettyDate(st.startDate)} 起算 · ` : ''}{last ? <>已计入到 {prettyDate(last.issueDate)} 账单</> : '还没有计入的账单'} · 仅保存在本机
          </div>
        </div>
        <div className={s.headActions}>
          <button className={s.btn} onClick={() => setModal('bills')}>上传账单</button>
          <button className={s.btn} onClick={() => setModal({ payment: null })} disabled={!ledger.members.length}>记录转账</button>
        </div>
      </div>
      {!ledger.members.length && (
        <div className={s.notice}>
          第一次使用：先在 <a href="#settings">设置</a> 里添加成员和他们的号码（可以先上传一期账单，号码会列在账单里），再设置起算日期和期初余额。
        </div>
      )}

      <nav className={s.tabs}>
        {PAGES.map(([k, label]) => (
          <a key={k} href={`#${k}`} className={`${s.tab} ${page === k ? s.tabOn : ''}`} onClick={(e) => { e.preventDefault(); go(k) }}>{label}</a>
        ))}
      </nav>

      {orphan.length > 0 && (
        <div className={s.notice}>
          账单里有没有归属的号码：{orphan.map(phone).join('、')}。这些线的费用没有算进任何人的余额。
          {admin && <> <button className={s.link} onClick={() => setModal('members')}>去设置</button></>}
        </div>
      )}

      {page === 'overview' && (
        <Overview ledger={ledger} admin={admin} lastBill={last} onChange={onChange} go={go} explain={(n) => setModal({ explain: n, onHistory: () => { setLineSel(n); go('history') } })} />
      )}
      {page === 'history' && <History ledger={ledger} line={lineSel} setLine={setLineSel} setViewer={setViewer} explain={(n) => setModal({ explain: n })} />}
      {page === 'bills' && <Bills ledger={ledger} admin={admin} onChange={onChange} />}
      {page === 'payments' && <Payments ledger={ledger} admin={admin} setModal={setModal} onChange={onChange} setViewer={setViewer} />}
      {page === 'statements' && <Statements ledger={ledger} admin={admin} onChange={onChange} />}
      {page === 'settings' && <Settings ledger={ledger} setModal={setModal} />}
    </>
  )
}

// ---------------------------------------------------------------------------

function Overview({ ledger, admin, lastBill, onChange, go, explain }) {
  const st = settingsOf(ledger)
  const collect = ledger.members.filter((m) => m.collect)
  const [months, setMonths] = React.useState(6)
  const [custom, setCustom] = React.useState('')
  const [copied, setCopied] = React.useState(null)
  const [busy, setBusy] = React.useState(null)
  const [msg, setMsg] = React.useState('')
  const n = custom ? Math.max(0, Math.min(36, parseInt(custom, 10) || 0)) : months

  const message = (m, pr) => {
    const first = m.name.split(' ')[0]
    const per = pr.lines.map((l) => `${tail(l.number)}：${l.balance < 0 ? `欠 ${fmt(-l.balance)}` : `余额 ${fmt(l.balance)}`}，+${n}×${fmt(l.monthly)} → ${fmt(l.request)}`).join('\n')
    return [
      `Hi ${first}，AT&T 话费结算（${st.startDate ? `从 ${prettyDate(st.startDate)} 起算，` : ''}计入到 ${lastBill ? prettyDate(lastBill.issueDate) : '-'} 的账单）`,
      `预收 ${n} 个月，每条线每月 ${fmt(st.perLineMonthly)}：`,
      per,
      `这次请转 ${fmt(pr.request)}。明细见附件 PDF 对账单。`,
    ]
      .filter(Boolean)
      .join('\n')
  }
  const copy = async (m, pr) => {
    try {
      await navigator.clipboard.writeText(message(m, pr))
      setCopied(m.id)
      setTimeout(() => setCopied(null), 1800)
    } catch {
      window.prompt('复制下面的文字', message(m, pr))
    }
  }
  const pdf = async (m) => {
    setBusy(`pdf-${m.id}`)
    try {
      await downloadPdf(ledger, m, { months: n, asOf: today() })
    } catch (e) {
      window.alert(`生成 PDF 失败：${e.message}`)
    }
    setBusy(null)
  }
  const save = async () => {
    setBusy('save')
    setMsg('')
    try {
      const rows = collect.flatMap((m) => prepayRows(ledger, m, n).lines.map((l) => ({ memberId: m.id, line: l.number, balance: l.balance, monthly: l.monthly, months: n, request: l.request })))
      const { ledger: l } = await api('statements', { method: 'POST', body: { date: today(), months: n, throughBill: lastBill?.id || null, rows } })
      onChange(l)
      setMsg('已保存。')
    } catch (e) {
      setMsg(e.message)
    }
    setBusy(null)
  }

  return (
    <>
      <div className={s.section}>
        {collect.map((m) => {
          const lp = lastPayment(ledger, m.id)
          const total = memberBalance(ledger, m)
          return (
            <div key={m.id} style={{ marginBottom: 18 }}>
              <div className={s.groupHead}>
                <strong>{m.name}</strong>
                <span className={s.muted}>
                  {m.lines.length > 1 && <>合计 <span className={tone(total)}>{fmt(total)}</span> · </>}
                  {lp ? <>最近转账 {lp.date} {fmt(lp.amount)}</> : '还没有转账记录'}
                </span>
              </div>
              <div className={s.cards}>
                {m.lines.map((num) => {
                  const bal = lineBalance(ledger, num)
                  return (
                    <button key={num} className={s.card} onClick={() => explain(num)}>
                      <div className={s.cardName}>
                        <span>{phone(num)}</span>
                        <span className={s.lines}>{balanceWords(bal)}</span>
                      </div>
                      <div className={`${s.amount} ${tone(bal)}`}>{fmt(Math.abs(bal))}</div>
                      <div className={s.cardWhy}>{bal < 0 ? '为什么欠这么多？点开看计算 ›' : '点开看计算 ›'}</div>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      <div className={s.section}>
        <div className={s.sectionHead}>
          <h3>预收计算 <span className={s.muted} style={{ fontWeight: 400 }}>每条线每月 {fmt(st.perLineMonthly)}</span></h3>
          <div className={s.chips}>
            {[3, 6, 12].map((k) => (
              <button key={k} className={`${s.chip} ${!custom && months === k ? s.chipOn : ''}`} onClick={() => { setMonths(k); setCustom('') }}>{k} 个月</button>
            ))}
            <input className={s.chipInput} inputMode="numeric" placeholder="其他" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))} aria-label="自定义月数" />
          </div>
        </div>
        <div className={s.list}>
          {collect.map((m) => {
            const pr = prepayRows(ledger, m, n)
            return (
              <div key={m.id} className={s.prBlock}>
                <div className={s.prHead}>
                  <strong>{m.name}</strong>
                  <span>
                    本次应收 <span className={s.strong} style={{ fontSize: 20 }}>{fmt(pr.request)}</span>
                  </span>
                </div>
                {pr.lines.map((l) => (
                  <div key={l.number} className={s.prLine}>
                    <span>{phone(l.number)}</span>
                    <span className={s.formula}>
                      {l.balance < 0 ? <><button className={s.whyLink} onClick={() => explain(l.number)}>欠 {fmt(-l.balance)}</button> + </> : ''}
                      {n} × {fmt(l.monthly)}
                      {l.balance > 0 ? <> − <button className={s.whyLink} onClick={() => explain(l.number)}>余额 {fmt(l.balance)}</button></> : ''}
                      {l.request === 0 && n > 0 ? '（余额够用）' : ''}
                    </span>
                    <span className={s.strong}>{fmt(l.request)}</span>
                  </div>
                ))}
                <div className={s.prActions}>
                  <button className={`${s.ghost} ${s.small}`} onClick={() => pdf(m)} disabled={busy === `pdf-${m.id}`}>{busy === `pdf-${m.id}` ? '生成中…' : '下载 PDF 对账单'}</button>
                  <button className={`${s.ghost} ${s.small}`} onClick={() => copy(m, pr)}>{copied === m.id ? '已复制 ✓' : '复制消息'}</button>
                </div>
              </div>
            )
          })}
        </div>
        <div className={s.muted} style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <span>每条线单独计算：应收 = 欠款（或减去余额）+ 月数 × 每月。</span>
          {admin && (
            <span>
              {msg && <span style={{ marginRight: 10 }}>{msg} <button className={s.link} onClick={() => go('statements')}>查看</button></span>}
              <button className={`${s.ghost} ${s.small}`} onClick={save} disabled={busy === 'save'}>保存为收款单</button>
            </span>
          )}
        </div>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------

function Pager({ page, pages, setPage }) {
  if (pages <= 1) return null
  return (
    <div className={s.pager}>
      <button className={`${s.ghost} ${s.small}`} disabled={page === 0} onClick={() => setPage(page - 1)}>‹ 较新</button>
      <span className={s.muted}>第 {page + 1} / {pages} 页</span>
      <button className={`${s.ghost} ${s.small}`} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>较早 ›</button>
    </div>
  )
}

function History({ ledger, line, setLine, setViewer, explain }) {
  const lines = allLines(ledger).sort((a, b) => Number(b.member.collect) - Number(a.member.collect))
  const entries = line ? lineTimeline(ledger, line).slice().reverse() : []
  const [page, setPage] = React.useState(0)
  React.useEffect(() => setPage(0), [line])
  const pages = Math.ceil(entries.length / PAGE_SIZE)
  const owner = line && ownerOf(ledger, line)
  return (
    <div className={s.section}>
      <div className={s.chips} style={{ marginBottom: 12 }}>
        {lines.map(({ number, member }) => (
          <button key={number} className={`${s.chip} ${number === line ? s.chipOn : ''}`} onClick={() => setLine(number)}>
            {member.name.split(' ')[0]} · {tail(number)}{!member.collect && '（不收款）'}
          </button>
        ))}
      </div>
      {line && (
        <div className={s.groupHead}>
          <strong>{owner?.name} · {phone(line)}</strong>
          <span>当前 <button className={`${s.whyLink} ${tone(lineBalance(ledger, line))} ${s.strong}`} onClick={() => explain(line)}>{fmt(lineBalance(ledger, line))}</button> <span className={s.muted}>（点开看计算）</span></span>
        </div>
      )}
      <div className={s.list}>
        {entries.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((e, i) => (
          <Entry key={i} e={e} ledger={ledger} setViewer={setViewer} />
        ))}
      </div>
      <Pager page={page} pages={pages} setPage={setPage} />
    </div>
  )
}

function Entry({ e, ledger, setViewer }) {
  const [open, setOpen] = React.useState(false)
  const st = settingsOf(ledger)
  const hasOneTime = e.kind === 'bill' && e.line.items.some((i) => i.section === 'Activity since last bill' && i.amount)
  return (
    <div className={s.entry}>
      <div className={s.entryMain}>
        <div>
          <span className={s.entryDate}>{e.date}</span>
          {e.kind === 'bill' && <>{billLabel(e.bill)} {e.bill.file && <a className={s.fileTag} href={fileUrl(e.bill.file.key)} target="_blank" rel="noreferrer">PDF</a>}</>}
          {e.kind === 'payment' && <span className={s.pos}>收到转账</span>}
          {e.kind === 'opening' && <strong>期初余额</strong>}
        </div>
        {e.kind === 'opening' && <div className={s.muted}>{st.openingNote || `${prettyDate(st.startDate)} 起算`}</div>}
        {e.kind === 'bill' && (
          <div className={s.muted}>
            月费+税费 {fmt(e.line.recurring)}
            {e.line.adjustmentTotal ? <> · 调整 {fmt(e.line.adjustmentTotal)}</> : null}
            {hasOneTime && (
              <>
                {' · '}
                <button className={s.link} onClick={() => setOpen((v) => !v)}>一次性 {fmt(e.line.activity)} {open ? '▴' : '▾'}</button>
              </>
            )}
          </div>
        )}
        {e.kind === 'payment' && (
          <>
            <div className={s.muted}>
              {e.payment.amount !== e.amount && <>这笔 {fmt(e.payment.amount)} 中分到本线 {fmt(e.amount)}</>}
              {e.payment.note && <>{e.payment.amount !== e.amount ? ' · ' : ''}{e.payment.note}</>}
            </div>
            <Thumbs files={e.payment.files} setViewer={setViewer} />
          </>
        )}
        {open && <OneTime lines={[e.line]} />}
      </div>
      <div className={s.entryNums}>
        <div className={e.amount > 0 ? s.pos : undefined}>{e.kind === 'opening' ? fmt(e.amount) : fmt(e.amount, { sign: true })}</div>
        <div className={s.muted}>余额 <span className={`${tone(e.balance)} ${s.strong}`}>{fmt(e.balance)}</span></div>
      </div>
    </div>
  )
}

function OneTime({ lines }) {
  const items = lines.flatMap((l) => l.items.filter((i) => i.section === 'Activity since last bill' && i.amount).map((i) => ({ ...i, number: l.number })))
  if (!items.length) return null
  const groups = []
  for (const i of items) {
    const g = groups.find((x) => x.number === i.number && x.desc === i.desc && x.unit === i.amount)
    if (g) {
      g.count += 1
      g.dates.push(i.date)
    } else groups.push({ number: i.number, desc: i.desc, unit: i.amount, count: 1, dates: [i.date] })
  }
  return (
    <ul className={s.itemList}>
      {groups.map((g, k) => (
        <li key={k}>
          <span className={s.muted}>
            {lines.length > 1 && `${tail(g.number)} · `}{g.desc}{g.count > 1 ? ` × ${g.count}` : ''} {g.dates.filter(Boolean).length > 0 && <>（{g.dates.filter(Boolean).join('、')}）</>}
          </span>
          <span className={s.muted} style={{ whiteSpace: 'nowrap' }}>{fmt(g.unit * g.count)}</span>
        </li>
      ))}
    </ul>
  )
}

function Thumbs({ files, setViewer }) {
  if (!files?.length) return null
  return (
    <div className={s.thumbs}>
      {files.map((f) =>
        f.type?.startsWith('image/') && f.type !== 'image/heic' ? (
          <img key={f.key} className={s.thumb} src={fileUrl(f.key)} alt={f.name} loading="lazy" onClick={() => setViewer(fileUrl(f.key))} />
        ) : (
          <a key={f.key} className={s.fileTag} href={fileUrl(f.key, true)}>{f.name}</a>
        )
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------

function Bills({ ledger, admin, onChange }) {
  const bills = sortedBills(ledger).reverse()
  const lines = allLines(ledger)
  const [open, setOpen] = React.useState(null)
  const [page, setPage] = React.useState(0)
  const pages = Math.ceil(bills.length / PAGE_SIZE)
  const st = settingsOf(ledger)
  const del = async (b) => {
    if (!window.confirm(`删除 ${billLabel(b)}？\n账单会从余额计算里去掉（PDF 会保留在回收站）。`)) return
    try {
      const { ledger: l } = await api(`bills/${b.id}`, { method: 'DELETE' })
      onChange(l)
    } catch (e) {
      window.alert(e.message)
    }
  }
  if (!bills.length) return <p className={s.muted}>还没有账单。</p>
  return (
    <>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>账单</th>
              {lines.map(({ number, member }) => (
                <th key={number} className={`${s.num} ${member.collect ? '' : s.hideSm}`}>
                  {member.name.split(' ')[0]}<div style={{ fontWeight: 400 }}>{tail(number)}</div>
                </th>
              ))}
              <th className={s.num}>合计</th>
            </tr>
          </thead>
          <tbody>
            {bills.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((b) => {
              const counted = isCounted(ledger, b)
              return (
                <React.Fragment key={b.id}>
                  <tr className={`${s.rowClick} ${counted ? '' : s.dimRow}`} onClick={() => setOpen(open === b.id ? null : b.id)}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <div>{open === b.id ? '▾' : '▸'} {b.issueDate}</div>
                      <div className={s.muted}>{counted ? (b.ok ? <span className={s.ok}>✓ 核对相符</span> : <span className={s.bad}>✗ 有不符</span>) : `起算日 ${prettyDate(st.startDate)} 前 · 不计入`}</div>
                    </td>
                    {lines.map(({ number, member }) => {
                      const l = b.lines.find((x) => x.number === number)
                      return <td key={number} className={`${s.num} ${member.collect ? '' : s.hideSm}`}>{l ? fmt(l.charge) : '—'}</td>
                    })}
                    <td className={`${s.num} ${s.strong}`}>{fmt(b.totalServices)}</td>
                  </tr>
                  {open === b.id && (
                    <tr className={s.detail}>
                      <td colSpan={lines.length + 2}>
                        <BillDetail bill={b} ledger={ledger} />
                        <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                          {b.file && <a className={s.ghost} style={{ textDecoration: 'none' }} href={fileUrl(b.file.key)} target="_blank" rel="noreferrer">打开 PDF</a>}
                          {b.file && <a className={s.ghost} style={{ textDecoration: 'none' }} href={fileUrl(b.file.key, true)}>下载</a>}
                          {admin && <button className={s.danger} onClick={() => del(b)}>删除这期</button>}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={pages} setPage={setPage} />
    </>
  )
}

export function BillDetail({ bill, ledger }) {
  return (
    <>
      <div className={s.muted} style={{ marginBottom: 8 }}>
        出账 {prettyDate(bill.issueDate)} · 一次性费用期间 {bill.activityPeriod} · 月费期间 {bill.monthlyPeriod} · 账单应付 {fmt(bill.totalDue)}
      </div>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>号码</th>
              <th className={s.num}>月费+税费</th>
              <th className={s.num}>一次性</th>
              <th className={s.num}>调整</th>
              <th className={s.num}>计入</th>
            </tr>
          </thead>
          <tbody>
            {bill.lines.map((l) => (
              <tr key={l.number}>
                <td style={{ whiteSpace: 'nowrap' }}>{phone(l.number)}<div className={s.muted}>{ownerOf(ledger, l.number)?.name || <span className={s.bad}>未分配</span>}</div></td>
                <td className={s.num}>{fmt(l.recurring)}</td>
                <td className={s.num}>{l.activity ? fmt(l.activity) : '—'}</td>
                <td className={s.num}>{l.adjustmentTotal ? fmt(l.adjustmentTotal) : '—'}</td>
                <td className={`${s.num} ${s.strong}`}>{fmt(l.charge)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <OneTime lines={bill.lines} />
      <details style={{ marginTop: 10 }}>
        <summary className={s.muted} style={{ cursor: 'pointer' }}>自动核对 {bill.checks.filter((c) => c.ok).length}/{bill.checks.length} 项通过</summary>
        <ul className={s.itemList}>
          {bill.checks.map((c, i) => (
            <li key={i}>
              <span>{c.ok ? <span className={s.ok}>✓</span> : <span className={s.bad}>✗</span>} {c.name}</span>
              <span className={s.muted}>{c.detail}</span>
            </li>
          ))}
        </ul>
        <p className={s.muted}>“一次性”是上期出账后发生的费用（国际日通行证、按比例补收等）；“调整”是账单首页里标了号码的抵扣（例如换机优惠），计入对应的线。</p>
      </details>
    </>
  )
}

// ---------------------------------------------------------------------------

function Payments({ ledger, admin, setModal, onChange, setViewer }) {
  const st = settingsOf(ledger)
  const list = ledger.payments.slice().sort((a, b) => b.date.localeCompare(a.date))
  const [page, setPage] = React.useState(0)
  const name = (id) => ledger.members.find((m) => m.id === id)?.name || id
  const del = async (p) => {
    if (!window.confirm(`删除 ${p.date} ${name(p.memberId)} ${fmt(p.amount)} 这笔转账？`)) return
    try {
      const { ledger: l } = await api(`payments/${p.id}`, { method: 'DELETE' })
      onChange(l)
    } catch (e) {
      window.alert(e.message)
    }
  }
  if (!list.length) return <p className={s.muted}>还没有转账记录。{st.startDate && `${prettyDate(st.startDate)} 当天及之前的转账已经算在期初余额里。`}</p>
  return (
    <>
      <div className={s.list}>
        {list.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((p) => {
          const alloc = allocationsOf(ledger, p)
          return (
            <div key={p.id} className={s.entry}>
              <div className={s.entryMain}>
                <div><span className={s.entryDate}>{p.date}</span>{name(p.memberId)}{st.startDate && p.date <= st.startDate && <span className={s.muted}>（起算日前，不计入）</span>}</div>
                <div className={s.muted}>
                  {Object.entries(alloc).map(([n, c]) => `${tail(n)} ${fmt(c)}`).join(' · ')}
                  {p.note && <> · {p.note}</>}
                </div>
                <Thumbs files={p.files} setViewer={setViewer} />
              </div>
              <div className={s.entryNums}>
                <div className={`${s.strong} ${s.pos}`}>{fmt(p.amount)}</div>
                {admin && (
                  <div>
                    <button className={s.link} onClick={() => setModal({ payment: p })}>编辑</button>{' '}
                    <button className={s.link} style={{ color: '#c62828' }} onClick={() => del(p)}>删除</button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      <Pager page={page} pages={Math.ceil(list.length / PAGE_SIZE)} setPage={setPage} />
    </>
  )
}

function Statements({ ledger, admin, onChange }) {
  const list = ledger.statements.slice().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  const name = (id) => ledger.members.find((m) => m.id === id)?.name || id
  const [busy, setBusy] = React.useState(null)
  const del = async (st) => {
    if (!window.confirm(`删除 ${st.date} 的收款单？`)) return
    try {
      const { ledger: l } = await api(`statements/${st.id}`, { method: 'DELETE' })
      onChange(l)
    } catch (e) {
      window.alert(e.message)
    }
  }
  const pdf = async (stmt, memberId) => {
    const m = ledger.members.find((x) => x.id === memberId)
    setBusy(`${stmt.id}-${memberId}`)
    try {
      await downloadPdf(ledger, m, { months: stmt.months, asOf: stmt.date, rows: stmt.rows.filter((r) => r.memberId === memberId) })
    } catch (e) {
      window.alert(`生成 PDF 失败：${e.message}`)
    }
    setBusy(null)
  }
  if (!list.length) return <p className={s.muted}>还没有收款单。在“概览”的预收计算里点“保存为收款单”，每次结算就会留一份记录。</p>
  return (
    <>
      {list.map((stmt, idx) => {
        const newer = list[idx - 1]
        const members = [...new Set(stmt.rows.map((r) => r.memberId))]
        return (
          <div key={stmt.id} className={s.section} style={{ marginBottom: 20 }}>
            <div className={s.sectionHead}>
              <div>
                <strong>{stmt.date}</strong> <span className={s.muted}>· 预收 {stmt.months} 个月{stmt.throughBill && ` · 计入到 ${stmt.throughBill} 账单`}{stmt.note && ` · ${stmt.note}`}</span>
              </div>
              {admin && <button className={s.link} style={{ color: '#c62828' }} onClick={() => del(stmt)}>删除</button>}
            </div>
            <div className={s.list}>
              {members.map((mid) => {
                const rows = stmt.rows.filter((r) => r.memberId === mid)
                const request = rows.reduce((a, r) => a + r.request, 0)
                const got = rows.reduce((a, r) => a + (r.line ? receivedBetween(ledger, r.line, stmt.date, newer?.date) : 0), 0)
                return (
                  <div key={mid} className={s.prBlock}>
                    <div className={s.prHead}>
                      <strong>{name(mid)}</strong>
                      <span>
                        应收 <span className={s.strong}>{fmt(request)}</span> · 之后收到 {fmt(got)}{' '}
                        {request > 0 && (got >= request ? <span className={s.ok}>✓</span> : <span className={s.warn}>差 {fmt(request - got)}</span>)}
                      </span>
                    </div>
                    {rows.map((r, i) => (
                      <div key={i} className={s.prLine}>
                        <span>{r.line ? phone(r.line) : '—'}</span>
                        <span className={s.formula}>当时余额 {fmt(r.balance)} · {r.months} × {fmt(r.monthly)}</span>
                        <span className={s.strong}>{fmt(r.request)}</span>
                      </div>
                    ))}
                    <div className={s.prActions}>
                      <button className={`${s.ghost} ${s.small}`} onClick={() => pdf(stmt, mid)} disabled={busy === `${stmt.id}-${mid}`}>
                        {busy === `${stmt.id}-${mid}` ? '生成中…' : '下载 PDF 对账单'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </>
  )
}

function Settings({ ledger, setModal }) {
  const st = settingsOf(ledger)
  return (
    <>
      <div className={s.section}>
        <div className={s.sectionHead}>
          <h3>起算和预收</h3>
          <button className={`${s.ghost} ${s.small}`} onClick={() => setModal('settings')}>编辑</button>
        </div>
        <div className={s.list}>
          <div className={s.prLine}><span>起算日期</span><span className={s.formula}>只计入之后出账的账单和之后的转账</span><span className={s.strong}>{st.startDate || '未设置（全部计入）'}</span></div>
          <div className={s.prLine}><span>每条线每月预收</span><span /><span className={s.strong}>{fmt(st.perLineMonthly)}</span></div>
          {allLines(ledger).filter((l) => l.member.collect).map(({ number, member }) => (
            <div key={number} className={s.prLine}><span>期初余额 · {member.name.split(' ')[0]} {tail(number)}</span><span /><span className={s.strong}>{fmt(st.opening[number] || 0)}</span></div>
          ))}
          {st.openingNote && <div className={s.prLine}><span>说明</span><span className={s.formula}>{st.openingNote}</span><span /></div>}
        </div>
      </div>
      <div className={s.section}>
        <div className={s.sectionHead}>
          <h3>成员和号码</h3>
          <button className={`${s.ghost} ${s.small}`} onClick={() => setModal('members')}>编辑</button>
        </div>
        <div className={s.list}>
          {ledger.members.map((m) => (
            <div key={m.id} className={s.prLine}><span>{m.name}</span><span className={s.formula}>{m.lines.map(phone).join('、')}</span><span>{m.collect ? '收款' : '不收款'}</span></div>
          ))}
        </div>
      </div>
      <p className={s.muted}>操作记录（最近 10 条）：</p>
      <ul className={s.itemList}>
        {(ledger.log || []).slice(-10).reverse().map((l, i) => (
          <li key={i}><span className={s.muted}>{l.action}</span><span className={s.muted}>{new Date(l.at).toLocaleString()}</span></li>
        ))}
      </ul>
    </>
  )
}

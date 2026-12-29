import * as React from 'react'
import * as s from './att.module.css'
import { api, BillDetail, fileUrl } from './App.jsx'
import { fmt, prettyDate, billLabel, parseMoney, phone, tail, settingsOf, allLines, lineBalance, splitCents, allocationsOf } from './ledger.js'

const todayIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function DropZone({ accept, multiple, onFiles, children }) {
  const ref = React.useRef(null)
  const [over, setOver] = React.useState(false)
  return (
    <div
      className={`${s.drop} ${over ? s.dropOn : ''}`}
      onClick={() => ref.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); onFiles([...e.dataTransfer.files]) }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && ref.current?.click()}
    >
      {children}
      <input ref={ref} type="file" accept={accept} multiple={multiple} hidden onChange={(e) => { onFiles([...e.target.files]); e.target.value = '' }} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Bills: pick PDFs -> server parses each -> review numbers + checks -> save

export function BillUpload({ ledger, onSaved, onClose }) {
  const [items, setItems] = React.useState([]) // {name, status, error, data, confirm, saved}
  const patch = (i, p) => setItems((xs) => xs.map((x, k) => (k === i ? { ...x, ...p } : x)))

  const add = async (files) => {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name))
    const start = items.length
    setItems((xs) => [...xs, ...pdfs.map((f) => ({ name: f.name, status: 'parsing' }))])
    // parse sequentially, in file order
    for (let k = 0; k < pdfs.length; k++) {
      const form = new FormData()
      form.append('file', pdfs[k])
      try {
        const data = await api('bills/parse', { method: 'POST', form })
        patch(start + k, { status: 'parsed', data })
      } catch (e) {
        patch(start + k, { status: 'error', error: e.message })
      }
    }
  }

  const save = async (i) => {
    const it = items[i]
    patch(i, { status: 'saving' })
    try {
      const { ledger: l } = await api('bills/commit', { method: 'POST', body: { sha256: it.data.sha256, replace: !!it.data.duplicate } })
      onSaved(l)
      patch(i, { status: 'saved' })
    } catch (e) {
      patch(i, { status: 'parsed', error: e.message })
    }
  }

  const ready = items.map((x, i) => [x, i]).filter(([x]) => x.status === 'parsed' && (x.data.bill.ok || x.confirm) && !x.data.duplicate?.sameFile)
  const saveAll = async () => {
    for (const [, i] of ready) await save(i)
  }

  return (
    <>
      <h3>上传 AT&T 账单 PDF</h3>
      <DropZone accept="application/pdf,.pdf" multiple onFiles={add}>
        把 PDF 拖到这里，或<u>点击选择</u>（可以一次选多期）
      </DropZone>
      {items.map((it, i) => (
        <div key={i} className={s.parsed}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <strong>{it.data ? billLabel(it.data.bill) : it.name}</strong>
            <span className={s.muted}>{it.name}</span>
          </div>
          {it.status === 'parsing' && <p className={s.muted}>读取中…</p>}
          {it.status === 'error' && <p className={s.error}>{it.error}</p>}
          {it.data && it.status !== 'saved' && (
            <>
              <div className={s.chips} style={{ margin: '8px 0' }}>
                {it.data.bill.lines.map((l) => {
                  const m = ledger.members.find((x) => x.lines.includes(l.number))
                  return <span key={l.number} className={s.badge}>{m ? m.name.split(' ')[0] : '未分配'} {tail(l.number)} {fmt(l.charge)}</span>
                })}
                <span className={s.badge}>本期合计 {fmt(it.data.bill.totalServices)}</span>
              </div>
              {it.data.bill.ok ? (
                <div className={s.ok}>✓ {it.data.bill.checks.length} 项自动核对全部相符</div>
              ) : (
                <div className={s.bad}>✗ 有 {it.data.bill.checks.filter((c) => !c.ok).length} 项核对不符，请展开看明细，对照 PDF 确认后再保存</div>
              )}
              {it.data.duplicate && (
                <div className={s.warn} style={{ marginTop: 4 }}>
                  {it.data.duplicate.sameFile ? '这个文件已经上传过了，不用再存。' : `${prettyDate(it.data.bill.issueDate)} 的账单已经存在，保存会替换旧的（旧 PDF 进回收站）。`}
                </div>
              )}
              <details style={{ marginTop: 8 }}>
                <summary className={s.muted} style={{ cursor: 'pointer' }}>展开每条线的明细</summary>
                <div style={{ marginTop: 8 }}><BillDetail bill={it.data.bill} ledger={ledger} /></div>
              </details>
              {!it.data.bill.ok && (
                <label className={s.muted} style={{ display: 'block', marginTop: 8 }}>
                  <input type="checkbox" checked={!!it.confirm} onChange={(e) => patch(i, { confirm: e.target.checked })} /> 我已经对照 PDF 核对过，仍然保存
                </label>
              )}
              {it.error && <p className={s.error}>{it.error}</p>}
              <div style={{ marginTop: 10 }}>
                <button className={`${s.btn} ${s.small}`} disabled={it.status === 'saving' || (!it.data.bill.ok && !it.confirm) || it.data.duplicate?.sameFile} onClick={() => save(i)}>
                  {it.status === 'saving' ? '保存中…' : it.data.duplicate ? '替换并保存' : '保存'}
                </button>
              </div>
            </>
          )}
          {it.status === 'saved' && <p className={s.ok}>✓ 已保存</p>}
        </div>
      ))}
      <div className={s.modalFoot}>
        {ready.length > 1 && <button className={s.btn} onClick={saveAll}>全部保存（{ready.length}）</button>}
        <button className={s.ghost} onClick={onClose}>完成</button>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------
// Payments: screenshot(s) -> OCR suggestions -> confirm member/date/amount -> save

/** shrink a photo to ≤2000px JPEG so uploads stay small; keeps non-decodable files (e.g. HEIC) as-is */
async function compress(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size < 1.5e6) return file
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * scale)
    c.height = Math.round(bmp.height * scale)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88))
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const pad = (n) => String(n).padStart(2, '0')

/** pull candidate amounts, dates and payer from screenshot text */
export function suggestFromText(text, members) {
  const amounts = []
  for (const m of text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})\b/g)) {
    const v = parseMoney(`${m[1]}.${m[2]}`)
    if (v && !amounts.includes(v)) amounts.push(v)
  }
  const now = new Date()
  const dates = []
  const pushDate = (y, mo, d) => {
    if (!mo || mo > 12 || d < 1 || d > 31) return
    if (!y) y = mo > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear()
    if (y < 100) y += 2000
    const iso = `${y}-${pad(mo)}-${pad(d)}`
    if (!dates.includes(iso)) dates.push(iso)
  }
  for (const m of text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/gi))
    pushDate(m[3] && Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]))
  for (const m of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) pushDate(Number(m[1]), Number(m[2]), Number(m[3]))
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/g)) pushDate(Number(m[3]), Number(m[1]), Number(m[2]))
  for (const m of text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日/g)) pushDate(Number(m[1]), Number(m[2]), Number(m[3]))
  const lower = text.toLowerCase()
  const payers = members.filter((m) => m.collect && m.name.toLowerCase().split(/\s+/).some((w) => w.length > 2 && lower.includes(w)))
  return { amounts, dates, payers }
}

let workerPromise = null
async function ocr(file) {
  if (!workerPromise) {
    // OCR runs in the browser with engine + language files served by the local server (no CDN)
    workerPromise = import('tesseract.js').then(({ createWorker }) =>
      createWorker('eng', 1, { workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract-core/', langPath: '/vendor/tessdata' })
    )
  }
  const worker = await workerPromise
  const { data } = await worker.recognize(file)
  return data.text || ''
}

export function PaymentForm({ ledger, payment, onSaved, onClose }) {
  const editing = !!payment
  const collect = ledger.members.filter((m) => m.collect)
  const [memberId, setMemberId] = React.useState(payment?.memberId || (collect.length === 1 ? collect[0].id : ''))
  const [date, setDate] = React.useState(payment?.date || todayIso())
  const [amount, setAmount] = React.useState(payment ? (payment.amount / 100).toFixed(2) : '')
  const [note, setNote] = React.useState(payment?.note || '')
  const [keep, setKeep] = React.useState(payment?.files || [])
  // per-line split, as text inputs; null = automatic split
  const [alloc, setAlloc] = React.useState(() => {
    if (!payment) return null
    const a = allocationsOf(ledger, payment)
    return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, (v / 100).toFixed(2)]))
  })
  const [files, setFiles] = React.useState([]) // {file, url}
  const [ocrState, setOcrState] = React.useState(null) // null | 'running' | {amounts, dates, payers} | 'failed'
  const [busy, setBusy] = React.useState(false)
  const [err, setErr] = React.useState('')

  React.useEffect(() => () => files.forEach((f) => URL.revokeObjectURL(f.url)), []) // eslint-disable-line

  const addFiles = async (list) => {
    const imgs = list.filter((f) => f.type.startsWith('image/') || /\.(heic|jpe?g|png|webp)$/i.test(f.name))
    if (!imgs.length) return
    const prepared = await Promise.all(imgs.map(compress))
    setFiles((xs) => [...xs, ...prepared.map((f) => ({ file: f, url: URL.createObjectURL(f) }))])
    if (editing) return
    setOcrState('running')
    try {
      const texts = []
      for (const f of prepared) texts.push(await ocr(f))
      const sug = suggestFromText(texts.join('\n'), ledger.members)
      setOcrState(sug)
      // prefill only when there is exactly one candidate; otherwise let the user pick
      if (sug.amounts.length === 1 && !amount) setAmount((sug.amounts[0] / 100).toFixed(2))
      if (sug.dates.length === 1) setDate(sug.dates[0])
      if (sug.payers.length === 1 && !memberId) setMemberId(sug.payers[0].id)
    } catch {
      setOcrState('failed')
    }
  }

  const cents = parseMoney(amount)
  const member = ledger.members.find((m) => m.id === memberId)
  const multi = member && member.lines.length > 1
  // automatic split: proportional to what each line owes for the next 6 months at the flat rate, else even
  const autoSplit = () => {
    if (!member || cents == null) return {}
    const st = settingsOf(ledger)
    const need = Object.fromEntries(member.lines.map((n) => [n, Math.max(0, 6 * st.perLineMonthly - lineBalance(ledger, n))]))
    return splitCents(cents, member.lines, need)
  }
  const allocCents = multi
    ? alloc
      ? Object.fromEntries(member.lines.map((n) => [n, parseMoney(alloc[n] || '0')]))
      : autoSplit()
    : member && cents != null
    ? { [member.lines[0]]: cents }
    : {}
  const allocSum = Object.values(allocCents).reduce((a, b) => a + (b ?? NaN), 0)
  const allocOk = !multi || (Object.values(allocCents).every((v) => v != null && v >= 0) && allocSum === cents)
  const valid = memberId && /^\d{4}-\d{2}-\d{2}$/.test(date) && cents != null && cents !== 0 && allocOk

  const submit = async () => {
    setBusy(true)
    setErr('')
    const form = new FormData()
    form.append('memberId', memberId)
    form.append('date', date)
    form.append('amount', (cents / 100).toFixed(2))
    form.append('note', note)
    form.append('allocations', JSON.stringify(allocCents))
    if (editing) form.append('keepFiles', JSON.stringify(keep.map((f) => f.key)))
    files.forEach((f) => form.append('files', f.file, f.file.name))
    try {
      const { ledger: l } = await api(editing ? `payments/${payment.id}` : 'payments', { method: editing ? 'PUT' : 'POST', form })
      onSaved(l)
      onClose()
    } catch (e) {
      setErr(e.message)
    }
    setBusy(false)
  }

  return (
    <>
      <h3>{editing ? '编辑转账' : '记录一笔转账'}</h3>
      <div className={s.field}>
        <DropZone accept="image/*,.heic" multiple onFiles={addFiles}>
          把转账截图拖到这里，或<u>点击选择</u>（会自动识别金额和日期，请再核对）
        </DropZone>
        {(keep.length > 0 || files.length > 0) && (
          <div className={s.thumbs} style={{ marginTop: 10 }}>
            {keep.map((f) => (
              <span key={f.key} style={{ position: 'relative' }}>
                <img className={s.thumb} src={fileUrl(f.key)} alt={f.name} />
                <button className={s.link} style={{ position: 'absolute', top: -6, right: -4, background: '#fff', borderRadius: 99, textDecoration: 'none' }} onClick={() => setKeep((k) => k.filter((x) => x.key !== f.key))} aria-label="移除">✕</button>
              </span>
            ))}
            {files.map((f, i) => (
              <span key={f.url} style={{ position: 'relative' }}>
                <img className={s.thumb} src={f.url} alt={f.file.name} />
                <button className={s.link} style={{ position: 'absolute', top: -6, right: -4, background: '#fff', borderRadius: 99, textDecoration: 'none' }} onClick={() => setFiles((xs) => xs.filter((_, k) => k !== i))} aria-label="移除">✕</button>
              </span>
            ))}
          </div>
        )}
        {ocrState === 'running' && <p className={s.muted}>正在本机识别截图里的文字…</p>}
        {ocrState === 'failed' && <p className={s.muted}>没能识别截图，请手动填写。</p>}
      </div>

      <div className={s.grid2}>
        <div className={s.field}>
          <label>付款人</label>
          <select className={s.select} value={memberId} onChange={(e) => { setMemberId(e.target.value); setAlloc(null) }}>
            <option value="">请选择</option>
            {ledger.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {ocrState?.payers?.length > 1 && <div className={s.suggest}>{ocrState.payers.map((m) => <button key={m.id} className={s.chip} onClick={() => setMemberId(m.id)}>{m.name}</button>)}</div>}
        </div>
        <div className={s.field}>
          <label>转账日期</label>
          <input className={s.input} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          {ocrState?.dates?.length > 1 && (
            <div className={s.suggest}>
              <span className={s.muted}>截图里的日期：</span>
              {ocrState.dates.map((d) => <button key={d} className={`${s.chip} ${d === date ? s.chipOn : ''}`} onClick={() => setDate(d)}>{d}</button>)}
            </div>
          )}
        </div>
      </div>
      <div className={s.field}>
        <label>金额（美元）</label>
        <input className={s.input} inputMode="decimal" placeholder="例如 362.11" value={amount} onChange={(e) => setAmount(e.target.value)} />
        {ocrState?.amounts?.length > 1 && (
          <div className={s.suggest}>
            <span className={s.muted}>截图里的金额：</span>
            {ocrState.amounts.map((a) => <button key={a} className={`${s.chip} ${a === cents ? s.chipOn : ''}`} onClick={() => setAmount((a / 100).toFixed(2))}>{fmt(a)}</button>)}
          </div>
        )}
        {amount && cents == null && <div className={s.error}>金额格式不对</div>}
      </div>
      {multi && cents != null && cents > 0 && (
        <div className={s.field}>
          <label>
            分到每条线{' '}
            {alloc ? (
              <button className={s.link} onClick={() => setAlloc(null)}>恢复自动分配</button>
            ) : (
              <span>（自动：按每条线 6 个月预收还差多少按比例分，可以改）</span>
            )}
          </label>
          {member.lines.map((n) => (
            <div key={n} className={s.allocRow}>
              <span>{phone(n)} <span className={s.muted}>当前 {fmt(lineBalance(ledger, n))}</span></span>
              <input
                className={s.input}
                inputMode="decimal"
                value={alloc ? alloc[n] ?? '' : ((allocCents[n] || 0) / 100).toFixed(2)}
                onChange={(e) => setAlloc({ ...Object.fromEntries(member.lines.map((k) => [k, ((allocCents[k] || 0) / 100).toFixed(2)])), ...(alloc || {}), [n]: e.target.value })}
              />
            </div>
          ))}
          {!allocOk && <div className={s.error}>各线合计 {fmt(allocSum)}，要等于转账金额 {fmt(cents)}</div>}
        </div>
      )}
      <div className={s.field}>
        <label>备注（可选）</label>
        <input className={s.input} placeholder="例如 Zelle，预收 6 个月" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      {valid && (
        <div className={s.notice} style={{ background: '#eef6ff', borderColor: '#cfe0f7', color: '#0b3a6e' }}>
          确认：<strong>{member?.name}</strong> 在 <strong>{prettyDate(date)}</strong> 转了 <strong>{fmt(cents)}</strong>
          {multi && <>（{member.lines.map((n) => `${tail(n)} ${fmt(allocCents[n])}`).join('，')}）</>}
          {settingsOf(ledger).startDate && date <= settingsOf(ledger).startDate && <div className={s.warn}>注意：这个日期不晚于起算日 {settingsOf(ledger).startDate}，不会计入余额。</div>}
        </div>
      )}
      {err && <p className={s.error}>{err}</p>}
      <div className={s.modalFoot}>
        <button className={s.ghost} onClick={onClose}>取消</button>
        <button className={s.btn} disabled={!valid || busy} onClick={submit}>{busy ? '保存中…' : '保存'}</button>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------

export function MembersForm({ ledger, onSaved, onClose }) {
  const [rows, setRows] = React.useState(ledger.members.map((m) => ({ ...m, linesText: m.lines.join(', ') })))
  const [err, setErr] = React.useState('')
  const set = (i, p) => setRows((xs) => xs.map((x, k) => (k === i ? { ...x, ...p } : x)))
  const save = async () => {
    setErr('')
    const members = rows.filter((r) => r.name.trim()).map((r) => ({
      id: r.id || r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: r.name.trim(),
      lines: r.linesText.split(/[,\s;，]+/).map((x) => x.replace(/\D/g, '')).filter(Boolean),
      collect: r.collect,
    }))
    const bad = members.flatMap((m) => m.lines).filter((l) => l.length !== 10)
    if (bad.length) return setErr(`号码要 10 位数字：${bad.join('、')}`)
    try {
      const { ledger: l } = await api('members', { method: 'PUT', body: { members } })
      onSaved(l)
      onClose()
    } catch (e) {
      setErr(e.message)
    }
  }
  return (
    <>
      <h3>成员和号码</h3>
      {rows.map((r, i) => (
        <div key={i} className={s.grid2} style={{ gridTemplateColumns: '1fr 1.4fr auto', alignItems: 'center', marginBottom: 8 }}>
          <input className={s.input} value={r.name} placeholder="名字" onChange={(e) => set(i, { name: e.target.value })} />
          <input className={s.input} value={r.linesText} placeholder="号码，逗号分隔" onChange={(e) => set(i, { linesText: e.target.value })} />
          <label className={s.muted} style={{ whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={r.collect} onChange={(e) => set(i, { collect: e.target.checked })} /> 收款
          </label>
        </div>
      ))}
      <button className={s.link} onClick={() => setRows((xs) => [...xs, { id: '', name: '', linesText: '', collect: true }])}>+ 添加成员</button>
      <BillNumbers ledger={ledger} rows={rows} />
      <p className={s.muted}>“收款”表示这个人需要转钱给你；不勾选的人（比如你自己）只显示费用。</p>
      {err && <p className={s.error}>{err}</p>}
      <div className={s.modalFoot}>
        <button className={s.ghost} onClick={onClose}>取消</button>
        <button className={s.btn} onClick={save}>保存</button>
      </div>
    </>
  )
}

// ---------------------------------------------------------------------------

export function SettingsForm({ ledger, onSaved, onClose }) {
  const st = settingsOf(ledger)
  const lines = allLines(ledger).filter((l) => l.member.collect)
  const [startDate, setStartDate] = React.useState(st.startDate)
  const [monthly, setMonthly] = React.useState((st.perLineMonthly / 100).toFixed(2))
  const [opening, setOpening] = React.useState(Object.fromEntries(lines.map(({ number }) => [number, ((st.opening[number] || 0) / 100).toFixed(2)])))
  const [note, setNote] = React.useState(st.openingNote)
  const [noteEn, setNoteEn] = React.useState(st.openingNoteEn || '')
  const [err, setErr] = React.useState('')
  const save = async () => {
    setErr('')
    const m = parseMoney(monthly)
    const op = Object.fromEntries(Object.entries(opening).map(([k, v]) => [k, parseMoney(v)]))
    if (!m || m <= 0) return setErr('每月预收金额不对')
    if (Object.values(op).some((v) => v == null)) return setErr('期初余额格式不对')
    try {
      const { ledger: l } = await api('settings', { method: 'PUT', body: { startDate, perLineMonthly: m, opening: op, openingNote: note, openingNoteEn: noteEn } })
      onSaved(l)
      onClose()
    } catch (e) {
      setErr(e.message)
    }
  }
  return (
    <>
      <h3>起算和预收</h3>
      <div className={s.grid2}>
        <div className={s.field}>
          <label>起算日期（之后出账的账单、之后的转账才计入）</label>
          <input className={s.input} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div className={s.field}>
          <label>每条线每月预收（美元）</label>
          <input className={s.input} inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        </div>
      </div>
      <div className={s.field}>
        <label>起算日的期初余额（正数 = 预存）</label>
        {lines.map(({ number, member }) => (
          <div key={number} className={s.allocRow}>
            <span>{member.name} · {phone(number)}</span>
            <input className={s.input} inputMode="decimal" value={opening[number]} onChange={(e) => setOpening({ ...opening, [number]: e.target.value })} />
          </div>
        ))}
      </div>
      <div className={s.field}>
        <label>期初说明（显示在明细里）</label>
        <input className={s.input} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className={s.field}>
        <label>期初说明（英文，用在 PDF 对账单里）</label>
        <input className={s.input} value={noteEn} onChange={(e) => setNoteEn(e.target.value)} />
      </div>
      {err && <p className={s.error}>{err}</p>}
      <div className={s.modalFoot}>
        <button className={s.ghost} onClick={onClose}>取消</button>
        <button className={s.btn} onClick={save}>保存</button>
      </div>
    </>
  )
}

/** numbers seen on uploaded bills that no member has yet, to make setup easy */
function BillNumbers({ ledger, rows }) {
  const used = new Set(rows.flatMap((r) => r.linesText.split(/[,\s;，]+/).map((x) => x.replace(/\D/g, ''))))
  const seen = new Map()
  for (const b of Object.values(ledger.bills || {})) for (const l of b.lines) if (!used.has(l.number)) seen.set(l.number, l.user)
  if (!seen.size) return null
  return (
    <p className={s.muted}>
      账单里还没分配的号码：{[...seen].map(([n, u]) => `${phone(n)}（${u}）`).join('、')}
    </p>
  )
}

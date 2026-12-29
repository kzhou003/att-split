// Parse an AT&T wireless PDF bill into per-line charges, in integer cents.
//
// The bill is read from positioned text (pdf.js via unpdf), rebuilt into rows by y-coordinate.
// Every number we keep is cross-checked against another number printed on the same bill
// (see `checks`); a bill whose checks fail should not be saved without a human looking at it.
import { getDocumentProxy } from "unpdf";

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const MONEY = /^-?\$[\d,]+\.\d{2}$/;

/** "-$1,299.99" -> -129999 ; "-" -> 0 */
export const cents = (s) => {
  if (s === "-" || s === "—") return 0;
  if (!MONEY.test(s)) throw new Error(`not a money value: ${s}`);
  const neg = s.startsWith("-");
  const [d, c] = s.replace(/[-$,]/g, "").split(".");
  return (neg ? -1 : 1) * (Number(d) * 100 + Number(c));
};

const isoDate = (mon, day, year) =>
  `${year}-${String(MONTHS[mon]).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}`;

/** Rows of { y, items:[{x,s}] , text } per page, top to bottom. */
async function readRows(data) {
  const pdf = await getDocumentProxy(data);
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const rows = [];
    for (const it of tc.items) {
      const s = (it.str || "").trim();
      if (!s) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (!row) rows.push((row = { y, items: [] }));
      row.items.push({ x, s });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      r.text = r.items.map((i) => i.s).join(" ").replace(/\s+/g, " ");
    }
    pages.push(rows);
  }
  return pages;
}

const digits = (phone) => phone.replace(/\D/g, "");

export async function parseAttBill(data) {
  const pages = await readRows(data instanceof Uint8Array ? data : new Uint8Array(data));
  const all = pages.flat();
  const text = all.map((r) => r.text);

  const find = (re) => {
    for (const t of text) {
      const m = t.match(re);
      if (m) return m;
    }
    return null;
  };

  // ---- header ----
  const issue = find(/Issue Date:\s*([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/);
  if (!issue) throw new Error("找不到 Issue Date：这不像是 AT&T 的账单 PDF");
  const issueDate = isoDate(issue[1], issue[2], issue[3]);
  const issueYear = Number(issue[3]);
  const account = find(/Account Number:\s*(\d+)/)?.[1] || null;

  const moneyAfter = (re) => {
    const m = find(new RegExp(re.source + String.raw`.*?(-?\$[\d,]+\.\d{2})\s*$`));
    return m ? cents(m[m.length - 1]) : null;
  };
  const lastBill = moneyAfter(/^Your last bill/);
  const totalServices = moneyAfter(/^Total services/);
  const totalDue = moneyAfter(/^Total due/);
  const remaining = moneyAfter(/^(Remaining balance|Credit balance|Past due|Balance)\b/);

  const usage = find(/Usage summary \(([A-Z][a-z]{2} \d{1,2}) - ([A-Z][a-z]{2} \d{1,2})\)/);
  const activityPeriod = usage ? `${usage[1]} - ${usage[2]}` : null;
  const monthly = find(/^Monthly charges ([A-Z][a-z]{2} \d{1,2} - [A-Z][a-z]{2} \d{1,2})/);
  const monthlyPeriod = monthly ? monthly[1] : null;

  // ---- service activity table: one row per line ----
  const rowRe = /^(\d{3}\.\d{3}\.\d{4}) ([A-Z][A-Z .'-]*?) (\d+) ((?:-?\$[\d,]+\.\d{2}|-) ){5}(-?\$[\d,]+\.\d{2})$/;
  const lines = [];
  let tableTotal = null;
  let inTable = false;
  for (const t of text) {
    if (/^Number User Page/.test(t)) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    const m = t.match(rowRe);
    if (m) {
      const vals = t.slice(t.indexOf(` ${m[3]} `) + m[3].length + 2).split(" ");
      const [activity, plan, equipment, fees, taxes, total] = vals.map(cents);
      lines.push({ number: digits(m[1]), user: m[2].trim(), activity, plan, equipment, fees, taxes, total, items: [] });
      continue;
    }
    const tm = t.match(/^Total ((?:-?\$[\d,]+\.\d{2}|-) ){5}(-?\$[\d,]+\.\d{2})$/);
    if (tm) {
      tableTotal = t.split(" ").slice(1).map(cents);
      break;
    }
  }
  if (!lines.length) throw new Error("没有在 PDF 里找到每条线的费用表（Service activity）");

  // ---- account-level payments and adjustments (adjustments may name a line) ----
  const adjustments = [];
  const payments = [];
  {
    let section = null;
    let last = null;
    for (const t of text) {
      if (/^Account activity/.test(t)) section = "start";
      if (!section) continue;
      if (/^Service activity/.test(t)) break;
      if (/^Payments\b/.test(t)) (section = "pay"), (last = null);
      else if (/^Adjustments\b/.test(t)) (section = "adj"), (last = null);
      else if (/^Total for|^Remaining balance|^Credit balance|^Your last bill/.test(t)) last = null;
      const m = t.match(/^\d+\. (.+?)(?: ([A-Z][a-z]{2} \d{1,2}))? (-?\$[\d,]+\.\d{2})$/);
      if (m && (section === "pay" || section === "adj")) {
        last = { desc: m[1], date: m[2] || null, amount: cents(m[3]), number: null };
        (section === "pay" ? payments : adjustments).push(last);
        continue;
      }
      const ph = t.match(/^(\d{3}\.\d{3}\.\d{4})$/);
      if (ph && last) last.number = digits(ph[1]);
    }
  }

  // ---- per-line detail sections: "Phone, 555.010.0001" ... "Total for 555.010.0001 $45.00" ----
  {
    let cur = null;
    let section = null;
    let pending = null; // last item, for wrapped descriptions
    for (const r of all) {
      // only the main column; the right column holds device-installment side notes
      const main = r.items.filter((i) => i.x < 400);
      if (!main.length) continue;
      const t = main.map((i) => i.s).join(" ").replace(/\s+/g, " ");
      const start = t.match(/^Phone, (\d{3}\.\d{3}\.\d{4})/);
      if (start) {
        cur = lines.find((l) => l.number === digits(start[1])) || null;
        section = null;
        pending = null;
        if (cur) cur.detailTotal = null;
        continue;
      }
      if (!cur) continue;
      const end = t.match(/^Total for (\d{3}\.\d{3}\.\d{4}) (-?\$[\d,]+\.\d{2})$/);
      if (end) {
        if (digits(end[1]) === cur.number) cur.detailTotal = cents(end[2]);
        cur = null;
        continue;
      }
      const head = t.match(/^(Activity since last bill|Monthly charges|Company fees & surcharges|Government fees & taxes|Equipment|Other charges and credits|Usage charges|Surcharges|One-time charges)\b/);
      if (head) {
        section = head[1];
        pending = null;
        continue;
      }
      const it = t.match(/^\d+\. (.+?)(?: ([A-Z][a-z]{2} \d{1,2}))? (-?\$[\d,]+\.\d{2})(?: <.*)?$/);
      if (it) {
        pending = { section, desc: it[1], date: it[2] || null, amount: cents(it[3]) };
        cur.items.push(pending);
        continue;
      }
      if (pending && main[0].x > 40 && !/continue/.test(t) && !/^\[\[|\]\]$/.test(t)) {
        pending.desc += ` ${t}`;
        pending = null;
      }
    }
  }

  // tidy descriptions: "Plan Oct 08 -" + date "Oct 21" is a range, and drop page-header bleed
  for (const l of lines) {
    for (const i of l.items) {
      i.desc = i.desc.replace(/\s*Page:\s*$/, "").replace(/\s+Page:\s+/, " ").trim();
      if (i.date && /[A-Z][a-z]{2} \d{1,2} -$/.test(i.desc.split(" ").slice(-3).join(" "))) {
        const m = i.desc.match(/^(.*?) ([A-Z][a-z]{2} \d{1,2} -)(.*)$/);
        if (m) (i.desc = `${m[1]}${m[3]}`.trim()), (i.date = `${m[2]} ${i.date}`);
      }
    }
  }

  // attribute line-tagged account adjustments (e.g. promo credits) to their line
  for (const l of lines) {
    l.adjustments = adjustments.filter((a) => a.number === l.number);
    l.adjustmentTotal = l.adjustments.reduce((s, a) => s + a.amount, 0);
    l.charge = l.total + l.adjustmentTotal; // what this line actually cost on this bill
    l.recurring = l.total - l.activity; // this cycle's monthly charges, without one-time activity
  }

  // ---- cross-checks ----
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail });
  const sum = (xs) => xs.reduce((a, b) => a + b, 0);
  const fmt = (c) => (c == null ? "?" : `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toFixed(2)}`);

  const lineSum = sum(lines.map((l) => l.total));
  add("各线合计 = 费用表 Total", tableTotal && lineSum === tableTotal[5], `${fmt(lineSum)} vs ${fmt(tableTotal?.[5])}`);
  if (tableTotal) {
    const cols = ["activity", "plan", "equipment", "fees", "taxes"];
    const okCols = cols.every((c, i) => sum(lines.map((l) => l[c])) === tableTotal[i]);
    add("费用表每一列合计", okCols, okCols ? "5 列都相符" : "某一列合计不符");
  }
  add("费用表 Total = Total services", totalServices != null && lineSum === totalServices, `${fmt(lineSum)} vs ${fmt(totalServices)}`);
  for (const l of lines) {
    const cs = l.activity + l.plan + l.equipment + l.fees + l.taxes;
    const ds = sum(l.items.map((i) => i.amount));
    const ok = cs === l.total && l.detailTotal === l.total && ds === l.total;
    add(`${fmtPhone(l.number)} 明细`, ok, `各列 ${fmt(cs)}，明细 ${l.items.length} 项合计 ${fmt(ds)}，Total for ${fmt(l.detailTotal)}，表中 ${fmt(l.total)}`);
  }
  if (lastBill != null && totalDue != null && totalServices != null) {
    const expect = lastBill + sum(payments.map((p) => p.amount)) + sum(adjustments.map((a) => a.amount)) + totalServices;
    add("上期 − 付款 − 调整 + 本期 = Total due", expect === totalDue, `${fmt(expect)} vs ${fmt(totalDue)}`);
  }
  const lineAdj = sum(lines.map((l) => l.adjustmentTotal));
  const unassigned = sum(adjustments.map((a) => a.amount)) - lineAdj;
  if (adjustments.length) add("调整都能对应到某条线", unassigned === 0, unassigned ? `${fmt(unassigned)} 未对应到线` : `${adjustments.length} 项`);

  // An issue date in January means "Dec 22 - Jan 21" crosses the year; keep the label as printed.
  const id = issueDate.slice(0, 7);
  return {
    id,
    issueDate,
    issueYear,
    account,
    activityPeriod,
    monthlyPeriod,
    lastBill,
    totalServices,
    totalDue,
    remaining,
    payments,
    adjustments,
    lines: lines.map(({ items, ...l }) => ({ ...l, items })),
    checks,
    ok: checks.every((c) => c.ok),
  };
}

export const fmtPhone = (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;

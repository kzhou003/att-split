// Build a demo data folder with made-up people, 555 numbers and synthetic bills, so the app can be
// tried (and screenshotted) without any real personal data.
//
//   node scripts/make-demo.mjs /tmp/att-demo     then   ATT_DATA_DIR=/tmp/att-demo PORT=5190 npm run serve
import fs from "node:fs";
import path from "node:path";

const out = path.resolve(process.argv[2] || "demo-data");
if (fs.existsSync(path.join(out, "ledger.json"))) {
  console.error(`${out} already has a ledger.json; pick an empty folder`);
  process.exit(1);
}
fs.mkdirSync(path.join(out, "files/payments"), { recursive: true });

const A1 = "5550100001", A2 = "5550100002", B1 = "5550100003", M1 = "5550100004", M2 = "5550100005";
const members = [
  { id: "alice", name: "Alice Chen", lines: [A1, A2], collect: true },
  { id: "bob", name: "Bob Lee", lines: [B1], collect: true },
  { id: "me", name: "Me", lines: [M1, M2], collect: false },
];
const USER = { [A1]: "ALICE CHEN", [A2]: "ALICE CHEN", [B1]: "BOB LEE", [M1]: "SAM DOE", [M2]: "SAM DOE" };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const period = (m) => `${MON[(m + 10) % 12]} 22 - ${MON[m - 1]} 21`; // activity since last bill
const nextPeriod = (m) => `${MON[m - 1]} 22 - ${MON[m % 12]} 21`;

const MONTHLY = (premium) =>
  premium
    ? [["Unlimited Premium PL - 5 Lines", 5599], ["Discount for monthly plan charge", -500], ["Discount for Signature members", -1000]]
    : [["Unlimited Premium PL - 5 Lines", 5099], ["Discount for monthly plan charge", -500], ["Discount for Signature members", -1000]];
const FEES = (premium) => (premium ? [["Administrative & Regulatory Cost Recovery Fee", 499], ["City Utility Users Surcharge", 7], ["Federal Universal Service Fee", 20]] : [["Administrative & Regulatory Cost Recovery Fee", 499], ["City Utility Users Surcharge", 7], ["Federal Universal Service Fee", 15]]);
const TAXES = (premium) => (premium ? [["State 911 Service Fee", 25], ["WA 988 TAX", 40], ["WA State Sales Tax - Telecom", 3]] : [["COUNTY 911 SERVICE FEE", 70], ["City District Sales Tax - Telecom", 3], ["City Sales Tax - Telecom", 4], ["State 911 Service Fee", 25], ["WA 988 TAX", 40], ["WA State Sales Tax - Telecom", 8]]);

// one-time activity per (month, line): [desc, date, cents]
const ONE_TIME = {
  ["3-" + A1]: Array.from({ length: 10 }, (_, i) => ["International Day Pass", `${i < 6 ? "Feb" : "Mar"} ${String(i < 6 ? 22 + i : i - 5).padStart(2, "0")}`, 1200]),
  ["4-" + A1]: Array.from({ length: 7 }, (_, i) => ["International Day Pass", `Mar ${String(23 + i).padStart(2, "0")}`, 1200]),
  ["5-" + A2]: [["International long distance 1 minute", null, 400]],
  ["6-" + B1]: [["International Day Pass", "Jun 02", 1200]],
};

function makeLine(m, number) {
  const premium = number === B1;
  const device = number === M1 || number === M2;
  const items = [];
  const activity = [...(ONE_TIME[`${m}-${number}`] || []), ...(device ? [[`Switcher Promo ${m + 4} of 36`, `${MON[(m + 10) % 12]} 27`, -695]] : [])];
  for (const [desc, date, amount] of activity) items.push({ section: "Activity since last bill", desc, date, amount });
  for (const [desc, amount] of MONTHLY(premium)) items.push({ section: "Monthly charges", desc, date: null, amount });
  if (device) items.push({ section: "Monthly charges", desc: `PHONE - Installment ${m + 4} of 36`, date: null, amount: 3612 });
  for (const [desc, amount] of FEES(premium)) items.push({ section: "Company fees & surcharges", desc, date: null, amount });
  for (const [desc, amount] of TAXES(premium)) items.push({ section: "Government fees & taxes", desc, date: null, amount });
  const sum = (sec) => items.filter((i) => i.section === sec).reduce((s, i) => s + i.amount, 0);
  const oneTime = sum("Activity since last bill");
  // one-time international charges carry a little extra tax, like real bills
  const extraTax = Math.round(oneTime > 0 ? oneTime * 0.02 : 0);
  if (extraTax) items.push({ section: "Government fees & taxes", desc: "WA State Sales Tax - Telecom (usage)", date: null, amount: extraTax });
  const equipment = device ? 3612 : 0;
  const plan = sum("Monthly charges") - equipment;
  const fees = sum("Company fees & surcharges");
  const taxes = sum("Government fees & taxes");
  const total = oneTime + plan + equipment + fees + taxes;
  const adjustments = device ? [{ desc: "Wireless - EIP Port In Promo Exception", date: `${MON[(m + 10) % 12]} 28`, amount: -973, number }] : [];
  const adjustmentTotal = adjustments.reduce((s, a) => s + a.amount, 0);
  return { number, user: USER[number], activity: oneTime, plan, equipment, fees, taxes, total, items, detailTotal: total, adjustments, adjustmentTotal, charge: total + adjustmentTotal, recurring: total - oneTime };
}

const fmt = (c) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toFixed(2)}`;
const bills = {};
let lastTotal = 0;
for (let m = 1; m <= 7; m++) {
  const lines = [A1, A2, B1, M1, M2].map((n) => makeLine(m, n));
  const totalServices = lines.reduce((s, l) => s + l.total, 0);
  const adjustments = lines.flatMap((l) => l.adjustments);
  const adjTotal = adjustments.reduce((s, a) => s + a.amount, 0);
  const payments = lastTotal ? [{ desc: "Payment posted", date: `${MON[m - 1]} 10`, amount: -(lastTotal + adjTotal), number: null }] : [];
  const totalDue = totalServices;
  const checks = [
    { name: "各线合计 = 费用表 Total", ok: true, detail: `${fmt(totalServices)} vs ${fmt(totalServices)}` },
    { name: "费用表每一列合计", ok: true, detail: "5 列都相符" },
    { name: "费用表 Total = Total services", ok: true, detail: `${fmt(totalServices)} vs ${fmt(totalServices)}` },
    ...lines.map((l) => ({ name: `${l.number.slice(0, 3)}.${l.number.slice(3, 6)}.${l.number.slice(6)} 明细`, ok: true, detail: `各列 ${fmt(l.total)}，明细 ${l.items.length} 项合计 ${fmt(l.total)}，Total for ${fmt(l.total)}，表中 ${fmt(l.total)}` })),
    { name: "上期 − 付款 − 调整 + 本期 = Total due", ok: true, detail: `${fmt(totalDue)} vs ${fmt(totalDue)}` },
    { name: "调整都能对应到某条线", ok: true, detail: `${adjustments.length} 项` },
  ];
  const issueDate = `2026-${String(m).padStart(2, "0")}-21`;
  bills[issueDate.slice(0, 7)] = {
    id: issueDate.slice(0, 7), issueDate, issueYear: 2026, account: "000000000000",
    activityPeriod: period(m), monthlyPeriod: nextPeriod(m),
    lastBill: lastTotal || null, totalServices, totalDue, remaining: 0,
    payments, adjustments, lines, checks, ok: true, file: null, uploadedAt: new Date().toISOString(),
  };
  lastTotal = totalServices;
}

// transfers; screenshots (if provided) are copied in by the caller via --shots
const shots = process.env.DEMO_SHOTS ? process.env.DEMO_SHOTS.split(",") : [];
const file = (i, date, id) => {
  if (!shots[i]) return [];
  const key = `files/payments/${date}-${id}-demo.png`;
  fs.copyFileSync(shots[i], path.join(out, key));
  return [{ key, name: "zelle.png", type: "image/png", size: fs.statSync(shots[i]).size }];
};
const now = new Date().toISOString();
const payments = [
  { id: "pay_demo1", memberId: "alice", date: "2026-04-02", amount: 30000, allocations: { [A1]: 18000, [A2]: 12000 }, note: "Zelle", files: file(0, "2026-04-02", "pay_demo1"), createdAt: now, updatedAt: now },
  { id: "pay_demo2", memberId: "bob", date: "2026-05-03", amount: 15000, allocations: { [B1]: 15000 }, note: "Zelle", files: file(1, "2026-05-03", "pay_demo2"), createdAt: now, updatedAt: now },
];

const ledger = {
  version: 2,
  members,
  settings: {
    startDate: "2026-01-12",
    perLineMonthly: 4200,
    opening: { [A1]: 24600, [A2]: 24600, [B1]: 24600 },
    openingNote: "1 月 12 日结清之前的费用，并按每条线 6 个月 × $41 预存 $246.00",
    openingNoteEn: "on Jan 12, 2026 earlier charges were settled and 6 months x $41.00 = $246.00 was prepaid on this line",
  },
  bills,
  payments,
  statements: [],
  log: [{ at: now, action: "demo data" }],
};
fs.writeFileSync(path.join(out, "ledger.json"), JSON.stringify(ledger, null, 1));
console.log(`demo data written to ${out}`);

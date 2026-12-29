// Local API for att-split. Everything lives on disk under DATA_DIR (default ./data, git-ignored):
//
//   data/ledger.json            members, settings, bills (parsed), transfers, collection requests
//   data/files/bills/*.pdf      original bill PDFs
//   data/files/payments/*       transfer screenshots
//   data/history/*.json         a snapshot of ledger.json before every change
//   data/trash/                 files removed from the ledger (never hard-deleted by the app)
//
// Routes (all JSON unless noted; money is integer cents):
//   GET    /api/ledger
//   GET    /api/file?key=files/...[&download=1]      raw file
//   POST   /api/bills/parse        form: file         parse + stage a PDF
//   POST   /api/bills/commit       { sha256, replace }
//   DELETE /api/bills/:id
//   POST   /api/payments           form: memberId, date, amount, allocations(json), note, files[]
//   PUT    /api/payments/:id       same, plus keepFiles(json)
//   DELETE /api/payments/:id
//   POST   /api/statements         { date, months, throughBill, rows, note }
//   DELETE /api/statements/:id
//   PUT    /api/members            { members }
//   PUT    /api/settings           { startDate, perLineMonthly, opening, openingNote, openingNoteEn }
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { parseAttBill } from "./parse.mjs";

export const DATA_DIR = path.resolve(process.env.ATT_DATA_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), "..", "data"));
const MAX_FILE = 25 * 1024 * 1024;
const DEFAULT_SETTINGS = { startDate: "", perLineMonthly: 4200, opening: {}, openingNote: "", openingNoteEn: "" };
const emptyLedger = () => ({ version: 2, members: [], settings: { ...DEFAULT_SETTINGS }, bills: {}, payments: [], statements: [], log: [] });

const TYPES = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", gif: "image/gif" };
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/gif": "gif", "application/pdf": "pdf" };

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status, error) => json({ error }, status);
const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- storage ----------
const abs = (key) => {
  const p = path.resolve(DATA_DIR, key);
  if (!p.startsWith(DATA_DIR + path.sep)) throw httpError(400, "bad path");
  return p;
};
async function writeFileAtomic(key, data) {
  const p = abs(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, p);
}
const readFileOrNull = async (key) => {
  try {
    return await fs.readFile(abs(key));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
async function moveToTrash(key) {
  const src = abs(key);
  const dest = abs(`trash/${new Date().toISOString().replace(/[:.]/g, "-")}-${key.replace(/\//g, "_")}`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rename(src, dest).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
}

export async function loadLedger() {
  const raw = await readFileOrNull("ledger.json");
  const ledger = raw ? JSON.parse(raw.toString("utf8")) : emptyLedger();
  ledger.settings = { ...DEFAULT_SETTINGS, ...(ledger.settings || {}) };
  return ledger;
}

// one writer at a time
let queue = Promise.resolve();
function mutate(action, fn) {
  const run = queue.then(async () => {
    const ledger = await loadLedger();
    const before = await readFileOrNull("ledger.json");
    const result = await fn(ledger);
    ledger.log = [...(ledger.log || []), { at: new Date().toISOString(), action }].slice(-1000);
    if (before) await writeFileAtomic(`history/${new Date().toISOString().replace(/[:.]/g, "-")}.json`, before);
    await writeFileAtomic("ledger.json", JSON.stringify(ledger, null, 1));
    await pruneHistory();
    return json({ ok: true, ...(result || {}), ledger });
  });
  queue = run.catch(() => {});
  return run;
}
async function pruneHistory(keep = 500) {
  const dir = abs("history/x").replace(/x$/, "");
  const files = (await fs.readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json")).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) await fs.unlink(path.join(dir, f)).catch(() => {});
}

// ---------- helpers ----------
const newId = (p) => `${p}_${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`;
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function parseAmount(v) {
  const s = String(v ?? "").replace(/[$,\s]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const [d, c = ""] = s.replace("-", "").split(".");
  const n = Number(d) * 100 + Number((c + "00").slice(0, 2));
  return s.startsWith("-") ? -n : n;
}

async function paymentFromForm(form, ledger, existing) {
  const memberId = String(form.get("memberId") || "");
  const member = ledger.members.find((m) => m.id === memberId);
  if (!member) throw httpError(400, "请选择付款人");
  const date = String(form.get("date") || "");
  if (!ISO.test(date)) throw httpError(400, "日期格式不对");
  const amount = parseAmount(form.get("amount"));
  if (amount == null || amount === 0) throw httpError(400, "金额不对");

  let allocations = {};
  try {
    allocations = JSON.parse(String(form.get("allocations") || "{}"));
  } catch {
    throw httpError(400, "分配格式不对");
  }
  if (!Object.keys(allocations).length && member.lines.length === 1) allocations = { [member.lines[0]]: amount };
  const keys = Object.keys(allocations);
  if (!keys.length || keys.some((k) => !member.lines.includes(k)) || Object.values(allocations).some((v) => !Number.isInteger(v)))
    throw httpError(400, "请把金额分配到这个人的号码上");
  const allocated = Object.values(allocations).reduce((a, b) => a + b, 0);
  if (allocated !== amount) throw httpError(400, `各号码分配合计 ${allocated / 100} 不等于转账金额 ${amount / 100}`);

  const id = existing?.id || newId("pay");
  let files = existing ? existing.files : [];
  if (existing && form.has("keepFiles")) {
    const keep = new Set(JSON.parse(String(form.get("keepFiles"))));
    for (const f of files.filter((f) => !keep.has(f.key))) await moveToTrash(f.key);
    files = files.filter((f) => keep.has(f.key));
  }
  for (const file of form.getAll("files")) {
    if (!file || typeof file === "string" || !file.size) continue;
    if (file.size > MAX_FILE) throw httpError(413, `${file.name} 太大`);
    const type = file.type || "image/jpeg";
    if (!EXT[type]) throw httpError(415, `不支持的文件类型 ${type}`);
    const buf = Buffer.from(await file.arrayBuffer());
    const key = `files/payments/${date}-${id}-${crypto.randomBytes(3).toString("hex")}.${EXT[type]}`;
    await writeFileAtomic(key, buf);
    files = [...files, { key, name: file.name, type, size: buf.length }];
  }
  const now = new Date().toISOString();
  return { id, memberId, date, amount, allocations, note: String(form.get("note") || "").slice(0, 500), files, createdAt: existing?.createdAt || now, updatedAt: now };
}

// ---------- handler ----------
export async function handle(req) {
  const url = new URL(req.url);
  const [route, arg] = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = req.method;
  try {
    if (route === "ledger" && method === "GET") return json({ ledger: await loadLedger() });

    if (route === "file" && method === "GET") {
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("files/")) return fail(400, "bad key");
      const data = await readFileOrNull(key);
      if (!data) return fail(404, "文件不存在");
      const name = path.basename(key);
      return new Response(data, {
        headers: {
          "content-type": TYPES[name.split(".").pop().toLowerCase()] || "application/octet-stream",
          "content-disposition": `${url.searchParams.has("download") ? "attachment" : "inline"}; filename="${name}"`,
          "cache-control": "no-store",
        },
      });
    }

    if (route === "bills" && arg === "parse" && method === "POST") {
      const form = await req.formData();
      const file = form.get("file");
      if (!file || typeof file === "string") return fail(400, "没有收到 PDF");
      if (file.size > MAX_FILE) return fail(413, "PDF 太大");
      const buf = Buffer.from(await file.arrayBuffer());
      if (buf.subarray(0, 5).toString() !== "%PDF-") return fail(415, `${file.name} 不是 PDF`);
      let bill;
      try {
        bill = await parseAttBill(new Uint8Array(buf));
      } catch (e) {
        return fail(422, `${file.name}：${e.message}`);
      }
      const hash = sha256(buf);
      await writeFileAtomic(`staging/${hash}.pdf`, buf);
      await writeFileAtomic(`staging/${hash}.json`, JSON.stringify({ name: file.name, bill }));
      const ledger = await loadLedger();
      const existing = ledger.bills[bill.id];
      return json({ sha256: hash, name: file.name, bill, duplicate: existing ? { id: existing.id, sameFile: existing.file?.sha256 === hash } : null });
    }

    if (route === "bills" && arg === "commit" && method === "POST") {
      const { sha256: hash, replace } = await req.json();
      if (!/^[0-9a-f]{64}$/.test(hash || "")) return fail(400, "bad hash");
      return await mutate("add bill", async (ledger) => {
        const meta = await readFileOrNull(`staging/${hash}.json`);
        const pdf = await readFileOrNull(`staging/${hash}.pdf`);
        if (!meta || !pdf) throw httpError(410, "上传已过期，请重新选择 PDF");
        const { name, bill } = JSON.parse(meta.toString("utf8"));
        const old = ledger.bills[bill.id];
        if (old && !replace) throw httpError(409, `${bill.issueDate} 的账单已经存在`);
        if (old?.file?.key) await moveToTrash(old.file.key);
        const key = `files/bills/${bill.issueDate}-${hash.slice(0, 8)}.pdf`;
        await writeFileAtomic(key, pdf);
        await fs.unlink(abs(`staging/${hash}.pdf`)).catch(() => {});
        await fs.unlink(abs(`staging/${hash}.json`)).catch(() => {});
        ledger.bills[bill.id] = { ...bill, file: { key, name, size: pdf.length, sha256: hash }, uploadedAt: new Date().toISOString() };
        return { id: bill.id };
      });
    }

    if (route === "bills" && arg && method === "DELETE") {
      return await mutate(`delete bill ${arg}`, async (ledger) => {
        const b = ledger.bills[arg];
        if (!b) throw httpError(404, "账单不存在");
        if (b.file?.key) await moveToTrash(b.file.key);
        delete ledger.bills[arg];
      });
    }

    if (route === "payments" && method === "POST" && !arg) {
      const form = await req.formData();
      return await mutate("add payment", async (ledger) => {
        const p = await paymentFromForm(form, ledger);
        ledger.payments.push(p);
        return { id: p.id };
      });
    }

    if (route === "payments" && arg && (method === "PUT" || method === "DELETE")) {
      const form = method === "PUT" ? await req.formData() : null;
      return await mutate(`${method === "PUT" ? "edit" : "delete"} payment ${arg}`, async (ledger) => {
        const i = ledger.payments.findIndex((p) => p.id === arg);
        if (i < 0) throw httpError(404, "转账记录不存在");
        if (method === "DELETE") {
          for (const f of ledger.payments[i].files) await moveToTrash(f.key);
          ledger.payments.splice(i, 1);
        } else {
          ledger.payments[i] = await paymentFromForm(form, ledger, ledger.payments[i]);
        }
      });
    }

    if (route === "statements" && method === "POST") {
      const body = await req.json();
      return await mutate("add statement", async (ledger) => {
        if (!ISO.test(body.date || "")) throw httpError(400, "日期格式不对");
        const rows = (body.rows || []).map((r) => ({
          memberId: String(r.memberId),
          line: String(r.line || ""),
          balance: Math.round(Number(r.balance)),
          monthly: Math.round(Number(r.monthly)),
          months: Math.round(Number(r.months)),
          request: Math.round(Number(r.request)),
        }));
        if (!rows.length || rows.some((r) => !Number.isFinite(r.request))) throw httpError(400, "收款单数据不完整");
        const s = { id: newId("st"), date: body.date, months: Number(body.months), throughBill: body.throughBill || null, rows, note: String(body.note || "").slice(0, 500), createdAt: new Date().toISOString() };
        ledger.statements.push(s);
        return { id: s.id };
      });
    }

    if (route === "statements" && arg && method === "DELETE") {
      return await mutate(`delete statement ${arg}`, async (ledger) => {
        ledger.statements = ledger.statements.filter((s) => s.id !== arg);
      });
    }

    if (route === "settings" && method === "PUT") {
      const b = await req.json();
      return await mutate("edit settings", async (ledger) => {
        if (b.startDate && !ISO.test(b.startDate)) throw httpError(400, "起始日期格式不对");
        const monthly = Number(b.perLineMonthly);
        if (!Number.isInteger(monthly) || monthly <= 0) throw httpError(400, "每条线月费不对");
        const opening = {};
        for (const [k, v] of Object.entries(b.opening || {})) {
          if (!/^\d{10}$/.test(k) || !Number.isInteger(v)) throw httpError(400, "期初余额格式不对");
          opening[k] = v;
        }
        ledger.settings = {
          startDate: b.startDate || "",
          perLineMonthly: monthly,
          opening,
          openingNote: String(b.openingNote || "").slice(0, 500),
          openingNoteEn: String(b.openingNoteEn || "").slice(0, 300),
        };
      });
    }

    if (route === "members" && method === "PUT") {
      const { members } = await req.json();
      return await mutate("edit members", async (ledger) => {
        if (!Array.isArray(members)) throw httpError(400, "成员列表格式不对");
        const ids = new Set();
        ledger.members = members.map((m) => {
          let id = String(m.id || "").replace(/[^\w-]/g, "") || newId("m");
          while (ids.has(id)) id = newId("m");
          ids.add(id);
          return {
            id,
            name: String(m.name).slice(0, 60),
            lines: (m.lines || []).map((l) => String(l).replace(/\D/g, "")).filter((l) => l.length === 10),
            collect: !!m.collect,
          };
        });
      });
    }

    return fail(404, "not found");
  } catch (e) {
    if (!e.status) console.error(e);
    return fail(e.status || 500, e.message || "服务器错误");
  }
}

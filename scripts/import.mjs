// Import AT&T bill PDFs (and, optionally, members + starting balances) into a running att-split.
//
//   npm run import -- "/path/to/folder/with/bills"              # bills only
//   npm run import -- "/path/to/bills" att.local.json           # bills + members/settings from a config file
//
// The config file holds personal data, so keep it out of git (*.local.json is ignored).
// See att.example.json for the format. Safe to re-run: bills already stored are skipped.
import fs from "node:fs";
import path from "node:path";

const [dir, configFile] = process.argv.slice(2);
const base = process.env.ATT_URL || `http://127.0.0.1:${process.env.PORT || 5180}`;
if (!dir) {
  console.error('usage: npm run import -- "<bills folder>" [config.local.json]');
  process.exit(1);
}

async function call(p, { method = "GET", body, form } = {}) {
  const res = await fetch(`${base}/api/${p}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: form || (body ? JSON.stringify(body) : undefined),
  }).catch(() => {
    console.error(`cannot reach ${base} — start the app first with: npm start`);
    process.exit(1);
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p}: ${data.error || res.status}`);
  return data;
}

if (configFile) {
  const cfg = JSON.parse(fs.readFileSync(configFile, "utf8"));
  if (cfg.members) {
    await call("members", { method: "PUT", body: { members: cfg.members } });
    console.log(`members: ${cfg.members.length}`);
  }
  if (cfg.settings) {
    await call("settings", { method: "PUT", body: cfg.settings });
    console.log(`settings: start ${cfg.settings.startDate || "(none)"}, ${cfg.settings.perLineMonthly / 100}/line/month`);
  }
}

let saved = 0;
for (const f of fs.readdirSync(dir).filter((f) => /\.pdf$/i.test(f)).sort()) {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(path.join(dir, f))], { type: "application/pdf" }), f);
  let parsed;
  try {
    parsed = await call("bills/parse", { method: "POST", form });
  } catch (e) {
    console.log(`skip  ${f}: ${e.message}`);
    continue;
  }
  if (parsed.duplicate?.sameFile) {
    console.log(`skip  ${f} (already stored)`);
    continue;
  }
  if (!parsed.bill.ok) {
    console.log(`HOLD  ${f}: some cross-checks failed; upload it in the app and review`);
    continue;
  }
  await call("bills/commit", { method: "POST", body: { sha256: parsed.sha256, replace: !!parsed.duplicate } });
  console.log(`saved ${f} -> ${parsed.bill.issueDate}`);
  saved++;
}
console.log(`done (${saved} new bill${saved === 1 ? "" : "s"})`);

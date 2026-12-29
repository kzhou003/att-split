# att-split

A local-only tool for splitting an AT&T family plan bill **per phone line**.

Upload the PDF bills from AT&T, record the transfers people send you (with screenshots), and it tells you each line's balance, why it is what it is, and how much to collect for the next few months. It can export a PDF statement for each person to review.

Everything runs on your own computer. There is no account, no cloud, no telemetry: bills, screenshots, names and phone numbers are stored in a local `data/` folder that git ignores. Even screenshot recognition (OCR) runs in your browser with engine files served from `node_modules`.

## Screenshots

All screenshots use made-up demo data (`npm run demo`): fake people, 555 numbers and synthetic bills.

**Overview: every line's balance and the prepay calculator.** Each line is tracked on its own; the request is *what the line owes + months × flat monthly rate*.

<img src="docs/screenshots/overview.png" width="760" alt="Overview with per-line balances and prepay calculator">

**Tap a balance to see why.** A plain-language sentence, the arithmetic (opening − bills + transfers), then month by month, with one-time charges such as international day passes highlighted.

<img src="docs/screenshots/explain.png" width="760" alt="Balance explanation popup">

**History per line**, newest first, with the running balance after every bill and transfer. Transfers keep their screenshots.

<img src="docs/screenshots/history.png" width="760" alt="Per-line history">

**Every bill is cross-checked.** Expand a bill to see each line's monthly charges, one-time charges and adjustments, and the automatic checks against the bill's own totals.

<img src="docs/screenshots/bill-detail.png" width="760" alt="Bill detail with cross-checks">

**Record a transfer from a screenshot.** OCR (in the browser, offline) fills in payer, date and amount; a payer with several lines gets the amount split across them, editable before saving.

<img src="docs/screenshots/record-transfer.png" width="760" alt="Record a transfer with OCR suggestions and per-line split">

**Transfers and saved collection requests**: each request shows how much has come in since.

<img src="docs/screenshots/transfers.png" width="760" alt="Transfers list">
<img src="docs/screenshots/statements.png" width="760" alt="Saved collection requests">

**PDF statement** to send each person for review.

<img src="docs/screenshots/pdf-statement.png" width="560" alt="PDF statement">

**Works on a phone.**

<img src="docs/screenshots/mobile-overview.png" width="260" alt="Mobile overview"> <img src="docs/screenshots/mobile-explain.png" width="260" alt="Mobile balance explanation">

## What it does

- **Reads AT&T PDF bills.** Every line's charge (plan, equipment, fees, taxes, one-time charges such as international day passes) is taken from the bill and cross-checked against the bill's own totals: line totals vs. the summary table, each column total, "Total services", each line's itemized detail, and *last bill − payments − adjustments + this bill = total due*. A bill that fails a check is not saved until you confirm you've compared it with the PDF.
- **Per-line balances** from a start date and opening balance you choose. Positive = prepaid, negative = owed.
- **Explains every balance.** Tap a balance to see: opening balance − bills (monthly vs. one-time) + transfers = balance, month by month, with each one-time charge listed.
- **Transfers with screenshots.** Drop a Zelle/Venmo/bank screenshot; OCR suggests payer, date and amount for you to confirm. A transfer from someone with several lines is split across them (editable).
- **Prepay calculator.** Pick 3/6/12 months (or any number): request = what the line owes + months × a flat per-line monthly rate. Copy a ready-to-send message, save the request, and later see how much of it has come in.
- **PDF statement** per person (English), with the summary, the amount to transfer and each line's full history.
- **Traceability.** Original PDFs and screenshots stay viewable; every change saves a snapshot of the ledger in `data/history/`; removed files go to `data/trash/` instead of being deleted.

## Setup

Requires Node.js 20 or newer.

```bash
git clone https://github.com/kzhou003/att-split.git
cd att-split
npm install
npm start            # builds the UI and serves it at http://localhost:5180
```

To look around first with made-up data: `npm run demo` (serves a demo ledger at http://localhost:5190 from `demo-data/`).

The server only listens on `127.0.0.1`.

### First run

1. **上传账单 / Upload bills**: drop in one or more AT&T PDFs.
2. **设置 / Settings → 成员和号码**: add each person and their 10-digit numbers (numbers from uploaded bills are listed to make this easy). Untick "收款" for people who don't pay you (e.g. yourself).
3. **设置 → 起算和预收**: optionally set a start date, each line's opening balance on that date, and the monthly prepay rate per line.

Or import a folder of bills plus your people/settings in one go:

```bash
cp att.example.json data/att.local.json     # edit it with your own people and lines
npm run import -- "/path/to/bills" data/att.local.json
```

## Data

| Path | Contents |
|---|---|
| `data/ledger.json` | members, settings, parsed bills, transfers, saved requests |
| `data/files/` | original bill PDFs and transfer screenshots |
| `data/history/` | ledger snapshot before every change (last 500) |
| `data/trash/` | files removed from the ledger |

Back up by copying the `data/` folder. Set `ATT_DATA_DIR` to keep it elsewhere and `PORT` to change the port.

## Development

```bash
npm run serve        # API + OCR files on :5180
npm run dev          # Vite with hot reload, proxies to :5180
npm test             # ledger math on made-up data
ATT_BILLS_DIR="/path/to/your/bills" npm test   # also check the parser against your own PDFs
```

- `server/parse.mjs`: AT&T PDF → per-line charges in integer cents, plus cross-checks
- `server/api.mjs`: file-based storage and the JSON API
- `src/ledger.js`: balance math (pure functions, unit-tested)
- `src/App.jsx`, `src/forms.jsx`, `src/Explain.jsx`, `src/pdf.js`: UI and PDF statement
- `scripts/make-demo.mjs`: generates the made-up demo ledger used for the screenshots

The parser targets the current AT&T Wireless bill layout (the "Service activity" table and per-line "Total for …" sections). If AT&T changes the layout, the cross-checks fail loudly rather than saving wrong numbers.

The UI is in Chinese; the PDF statement is in English.

## License

MIT

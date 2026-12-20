# ITR Companion

A private, local web app for preparing an individual income-tax return under the **Income-tax Act, 2025**
(as amended by the Finance Act, 2026) and the **Income-tax Rules, 2026**, built from the official PDFs.

## Run it

```sh
cd ~/projects/itr-companion
npm start            # http://127.0.0.1:4317 – local only
npm test             # engine tests (hand-worked cases)
```

No dependencies beyond Node. Optional tools: `brew install poppler` to read PDFs, and `brew install qpdf` to open
password-protected ones (AIS, TIS, Form 26AS).

Your data is stored only in your browser's localStorage, as plain text, so keep FileVault on (Settings shows whether it is).
Back up from Settings, with a password.

## Home and File ITR

- **Home** shows the one number that matters today, what to do next, both regimes, and the dates ahead. It follows this computer's clock: year in progress (to 31 March), get ready to file (to 15 June), file (to 31 July), late return (to 31 December), closed. `public/js/calendar.js` decides the stage; tests in `test/calendar.test.js`.
- The tax follows the date too. After 31 July an unfiled return carries the late fee and interest, and the old regime is off. Once you mark it as filed, it keeps the date you filed.
- To see another day, add it to the address: `http://127.0.0.1:4317/?today=2027-04-10`. A banner says it is a preview, and a return can't be marked as filed in it.
- **File ITR** is four steps: your details, income and Form 130, deductions, summary. Each section opens in place and uses the same fields as the single pages. Where Form 168 / AIS has more than you entered, it asks which figure is right.
- ITR-1 or ITR-2 is chosen from rule 164 (`form.js`), with the reasons. Business or freelance income (ITR-3, ITR-4) is not covered.
- The app does not submit anything. The last step hands over to the e-filing portal, and you note the filing and e-verification dates.
- Fonts (Plus Jakarta Sans, Inter) are served from `public/fonts`, under the SIL Open Font License.

## What's inside

| Part | What it does |
|---|---|
| **Law library** | All 536 sections + 16 schedules of the Act, 333 rules + 2 appendices of the 2026 Rules, and the 1962 Rules, exactly as printed. Search, cross-reference links, amendment footnotes kept separate (they quote *old* wording), and a link to the exact page of the original PDF. |
| **Plain-English layer** | Summaries of ~60 key provisions, topic guides (regime choice, RSUs, buying a home, shares, deadlines, advance tax, rent) and an old→new section map (80C → 123, 24(b) → 22, 112A → 198 …). |
| **Return inputs** | Profile, salary & RSU vests, house property (with purchase TDS / stamp-duty checks), capital gains (CSV import, RSU vest lots, USD × TT rate), other & foreign income, foreign assets, deductions, taxes paid. |
| **Importers** | Zerodha Console Tax P&L (.xlsx) on the Capital gains page – read locally, re-import replaces the previous import. CSV for any other broker. |
| **Engine** | `public/js/engine/` – pure functions, both regimes, every line carries the provision that produced it. Amounts are whole paise and rates whole basis points (`money.js`), so nothing depends on floating-point rounding. |
| **Results** | Side-by-side computation, return worksheet grouped by ITR schedule, advance-tax planner, checklist. |

## Where each number comes from

`public/js/engine/rates.js` lists every figure with its source, by tax year (`RATES["2026-27"]`). A year with no entry is refused rather than computed with another year's rates:

- `act:` / `rules:` – read from your books (section/rule cited).
- `finance:` – Finance Act, 2026: old-regime slabs (First Schedule Part I-B Para A), surcharge (Para F; s.3(4)(b) Sl. 10 for the new regime) and cess (s.3(15)). Checked against the Gazette text; chips open the exact PDF page.
- `notified:` – Cost Inflation Index (s.72(8)(a)); edit in Settings.

## Rebuilding the law data

```sh
tools/build-data.sh <act.pdf> <rules2026.pdf> <rules1962.pdf>   # needs pdftotext (poppler)
```

The parser (`tools/parse_book.py`) only strips page headers/footers and splits by section; it never rewrites text.
A coverage check during development matched source and parsed word counts to within 0.15%.

## Known limits

- Individuals only (no business/profession income, firms, companies, trusts).
- Rates are for tax year 2026-27. To add a later year, add its entry to `RATES` from that year's Act and Finance Act, with tests.
- Rupee limits in s.82, 85 and 86 are counted over all sales of the year; the other conditions of those sections are for you to check.
- SBI TT buying rates (rule 206) for dollar shares are filled in from `public/data/sbi-usd.json` (month-end cards since 2020, from the MIT-licensed archive https://github.com/sahilgupta/sbi-fx-ratekeeper). A finished month that isn't in it is downloaded by `server.js`; that request carries none of your data. A typed rate always wins. The archive has gaps, so check the linked SBI card before filing.
- Sold vest shares are matched to the earliest vest first. Change the vest on the Capital gains page if your broker's gain/loss report says otherwise.
- The printed ITR forms are not in the books: rule 164 says who uses which form, and the worksheet groups figures the way past forms did.
- Not professional advice. Review with a chartered accountant before filing.

## Your own data

`private/` is git-ignored: keep backups there, never in a tracked folder. The browser copy lives in localStorage on this computer only.
Example figures in the code (`sample.js`, tests) are invented; keep it that way.

## Using it for anyone (v2)

1. **People** (the name at the top, or All pages): add a person for each colleague or family member. Each has their own data for every tax year. Export or import per person from Settings.
2. **About the person**: residency, date of birth, and yes/no answers ("I pay rent", "I have RSUs", …).
3. **Documents**: a checklist built from those answers. It says what each document is, where to get it, and which page it feeds. Tick items off, print it, or copy it as text to send to someone.
4. **Enter income**. Imports:
   - **Form 16 / Form No. 130 (PDF)** on the Salary page;
   - **last year's filed ITR (PDF)** on Documents, which copies losses carried forward and checks last year against this year;
   - **Zerodha Tax P&L (.xlsx)** on Capital gains.

   The PDFs are converted to text by the local server using `pdftotext` (poppler: `brew install poppler`). The endpoint accepts only same-origin requests on 127.0.0.1, and its temp file is deleted straight away.
5. **What to do**: which regime to choose and why, and every tax-saving option with its exact saving. Each saving comes from re-running the full computation with that one change. It also shows how the law taxes each place money can go. This is tax treatment only, not investment advice.
6. **Return worksheet** and **Filing checklist**.

## Start here, regimes and savings

- **Start here** asks 16 yes/no questions one at a time. Afterwards the menu hides pages that don't apply (salary, house property, capital gains), and pages hide cards you said no to (RSU vests, rent, foreign income), each with a "+ add" button to bring it back.
- Fields that count only in the old regime carry an **Old regime only** badge and are faded when the return uses the new regime.
- Deduction and exemption fields show **Saves ₹X**: the full computation re-run with that field at zero, in both regimes (`savingFor` in `ui.js`).
- Labels are plain English with the familiar old section names (80C, 80D, 24(b)…); the new sections stay in the chips.
- **AIS check** reads the AIS or TIS PDF from the portal (password: PAN in small letters + date of birth DDMMYYYY, tried automatically from About the person and handed to `qpdf` through standard input, never on a command line) and compares each kind of income with the return. Reader: `public/js/importers/ais.js`.

## Excel and PDF

- **Download Excel / Upload Excel or PDF** on every input page: Salary (employers, rent, RSU vests), House property (also per house, for a loan-interest certificate), Capital gains, Other & foreign income, Deductions, Taxes paid; all sheets together in Settings.
- PDFs: Form 16, payslips, filed ITRs and AIS/TIS go to their own readers. Anything else is read as a table (a heading row, then rows; two-line headings and month-by-month payroll reports with a Total column are handled) or as "Label  value" lines, with the same column names and aliases as the Excel sheets. Scanned PDFs have no text and can't be read. Edit the workbook in Excel, Numbers or Google Sheets and import it back. A sheet exported from the app replaces that list (matched by the Row ID column); any other `.xlsx`/`.csv`, such as a broker's or bank's, is matched by column names and only adds rows, skipping duplicates. Each import shows a summary with **Undo**.
- **Save as PDF** prints the same tables (choose "Save as PDF" in the print dialog).
- Importing last year's filed ITR (PDF) also adds the house from Schedule HP if it is not there yet.
- Code: `public/js/sheets.js` (columns, aliases, merge rules), `public/js/importers/xlsx-write.js` (writer); tests in `test/sheets.test.js`.

## Checks on every import, history and several tabs

- Nothing read from a file is saved until you have seen it next to the figure it would replace (`review.js`). Amounts that can't be read are refused, never saved as 0. Every import has an **Undo**.
- If Form 16 shows less pay than the split already entered (for example from a payslip projection), the parts are reduced to match Form 16 and the app says so.
- Loading the same file twice adds nothing; identical lots inside one file are all kept.
- **Change history** (Settings): every change with its time, source, old and new value. The app only ever adds to it, keeps the last 5,000 changes per return, and masks PAN, date of birth and account numbers. It lives in this browser, so it is a record for you, not tamper-proof evidence.
- Open the app in several tabs if you like: each takes in what the others saved before it writes.

## Limits shown on the input pages

Each amount field with a legal cap shows it next to the label (e.g. "Max ₹50,000"), and warns when the figure entered is above it. Shared caps have a meter: the s.123 ₹1.5 lakh basket, both s.126 groups, employer PF + NPS + superannuation (₹7.5 lakh), and the ₹1.25 lakh s.198 long-term equity exemption. The numbers come from `rates.js`, the same source the engine uses.

## Interactive features

- **What-if sliders** (What to do page): own NPS, s.123 investments, health insurance, rent, employer NPS % and extra income. Both regimes are recalculated live, and nothing is saved until you click "Apply to return".
- **Charts**: regime comparison bars (tax, surcharge and cess) and where the income comes from, on the What to do page, and the income bar on Home.
- **Search palette**: press ⌘K / Ctrl K or `/` to jump to a page, switch person or run an action.
- **Light/dark theme** button in the header. The first visit follows your system setting.
- **Collapsible cards**: click a card header. The state is remembered for the browser session.
- **Previous/next footer** with progress on every step page, animated totals in the tax bar, and a bottom bar with a slide-in list of all pages on phones.

## Guided setup

New returns open on **Guided setup**. It goes one section at a time (only the sections your yes/no answers need):

1. **Upload the documents** for the section: PDF, Excel, CSV, Word, or a photo / screenshot. Several at once is fine.
   Scanned PDFs and images are read with on-device text recognition (Apple Vision, `tools/ocr.swift`, built on first use).
2. **Check what was read.** Nothing is saved yet. Each figure shows the old value, the new one, and the line of the
   document it came from. Correct it, untick it, or save. Figures read from images are flagged "Check every digit".
3. **Complete the details.** Fields marked with a red **\*** are required: the section can't be left, and the guide
   can't be finished, until they're filled (PAN and dates are also checked for format).
4. **Overview**: both regimes' tax, anything still missing, and a link to edit each part.

After that, every page is in the menu as before, and every field can still be changed.
None of your data leaves the computer: files are converted to text by `server.js` on 127.0.0.1 and deleted straight away.

# Community Fund Management Module — Business Requirements Specification (BRS)

> **Module of**: The Village (ระบบบริหารจัดการหมู่บ้าน)  
> **Architecture**: Tauri v2 + Rust Workspace (`village-core`, `src-tauri`, `village-server`) + SQLite WAL + PostgreSQL 16+ Cloud Sync + React 19 + TypeScript + Tailwind CSS v4  
> **Approved Roadmap**: Phases **PF0 – PF9** in [plans.html](../plans.html)

---

## 1. Confirmed Business Requirements (Interview Q1–Q28)

### A. Fund Structure & Governance
- **Legal Structure (Q1)**: Unregistered community savings group operating under internal bylaws (*กลุ่มออมทรัพย์ / กองทุนชุมชนจัดตั้งกันเองตามข้อบังคับภายใน*). Deposits and loans are strictly restricted to registered members.
- **Multi-Fund / Multi-Branch (Q2)**: Supports multiple independent funds/branches in one system (`fund_id` scoping across all ledgers, products, members, contracts, and reports) from Day 1.
- **Governance & Approval (Q3)**: **Maker-Checker** (`maker_user_id != checker_user_id`) combined with **Tiered Approval Limits** configurable per fund.
- **Accounting Period (Q4)**: Configurable fiscal year per fund (default `1 Jan – 31 Dec`; supports `1 Oct – 30 Sep` or custom dates).

### B. Member Management
- **Strict Resident Link (Q5, Q24)**: Every fund member **must** link to an existing village resident (`resident_id NOT NULL REFERENCES residents(id)`). Independent membership per fund (`UNIQUE(fund_id, resident_id)`). Inherits `residents`'s `AES-256-GCM` National ID encryption, `HMAC-SHA256` blind index, PDPA masking, and `PII_REVEAL` audit logging.
- **Entry Fee (Q6)**: Configurable entry fee per fund (may be `0.00` THB). No separate share-capital ledger in MVP (uses deposit accounts).
- **Multiple Accounts & Loans (Q7)**: Members may hold multiple deposit accounts and multiple active loan contracts concurrently, subject to per-loan-product quotas.
- **Status & Clear-Before-Exit (Q8)**: Statuses `active` / `suspended` / `resigned` / `deceased`. Resignation/termination is strictly blocked if any deposit balance > 0, active loan balance > 0, or active guarantor obligation exists. Optional identity/member documents stored in encrypted `vault/`.

### C. Fund Capital & Liquidity Management
- **Pooled Liquidity & Reserve Floor (Q9)**: Both Fund Capital and Member Deposits may be lent out, governed by a configurable **Minimum Liquidity Reserve** (% of total deposits or fixed floor) per fund with warn/block enforcement on disbursement and capital withdrawal.
- **Cash & Bank Accounts (Q10)**: Per-fund Cash-on-Hand account + multiple Fund Bank Accounts. Supports initial capital, contributions, donations, cash↔bank transfers. **Capital withdrawal/reduction requires Maker-Checker**.

### D. Deposit Management
- **Product Archetypes (Q11)**: Configurable deposit products supporting (1) **General Savings** (min opening, min balance, withdrawal limit) and (2) **Special / Monthly Commitment Savings** (max withdrawals/month or lock period), plus **Dormant** status.
- **Deposit Interest (Q12, Q25)**: **Daily Balance** calculation (`Actual/365` or `Actual/Actual` leap year), 6-decimal daily accrual rounded Half-Up to 2 decimals (satang) on posting, effective-dated rate history table, configurable posting schedules (monthly / semi-annual / annual + accrued payout on account closure), optional WHT (default `0%`).
- **Channels & Approval (Q13)**: Cash & Bank Transfer. Deposits and withdrawals within threshold post immediately; **withdrawals above threshold and account closures require Maker-Checker**.

### E. Loan Products & Policies
- **Interest Methods & Schedules (Q14, Q25)**: Configurable products supporting (1) **Effective / Reducing Balance** (equal installment PMT and equal principal + actual-day interest) and (2) **Flat Rate**. All repayment frequencies supported: monthly, quarterly, semi-annual, annual, bullet (single payment), and custom schedule. Rounded Half-Up to 2 decimals (satang) with residual adjustment on final installment.
- **Eligibility, Guarantors & Collateral (Q15)**: Configurable min membership duration, min deposit multiplier (or unlimited), overdue debt block, guarantor count (`0..N`) + max active guarantee quota per member (self-guarantee blocked), optional collateral recording.
- **Late Penalty, Early Settlement & Restructuring (Q16)**: Configurable grace period + annual % on overdue balance or fixed fee/installment (can be `0`). Early settlement = remaining principal + accrued interest to date + unpaid penalties (no prepayment penalty; configurable Flat Rate rebate). Renewal/restructuring deferred to post-MVP.

### F. Loan Origination (4 Distinct Business Events — Q17)
1. **Application**: Automated eligibility checks; zero financial impact.
2. **Approval**: Maker-Checker + role tier limit; supports full approval, partial approval (adjusted amount/term with reason), or rejection (mandatory reason); zero financial impact.
3. **Contract**: Freezes product terms into contract snapshot + generates amortization schedule; printable A4 PDF for wet signature + confirmation/scan upload; zero financial impact.
4. **Disbursement**: Checks cash/bank balance & Minimum Liquidity Reserve; lump-sum disbursement via Cash / Bank Transfer / Member Deposit Account; posts balanced ledger entry and starts interest clock.

### G. Loan Repayment & Aging (Q18, Q26)
- **Channels**: Cash, Bank Transfer, or Debit from Member Deposit Account.
- **Waterfall Allocation**: Strictly **(1) Late Penalty → (2) Due/Accrued Interest → (3) Principal**.
- **Partial & Overpayment**: Partial payments allowed. **Overpayments are always held/applied as Advance Installment** (never auto-curtailment of principal; full early payoff uses Early Settlement).
- **Aging & NPL**: Standard buckets `1–30`, `31–60`, `61–90`, `>90` DPD. Exceeding grace period sets `overdue`; exceeding per-fund NPL threshold (default 90 days) sets `defaulted`.

### H. Accounting, RBAC, Documents, Security & Sync (Q19–Q28)
- **Automated Double-Entry Ledger (Q19)**: Every financial transaction atomically posts balanced `Dr == Cr` journal entries (`fund_journal_entries` + `fund_journal_lines`), operating expenses, income/expense summary, basic balance sheet, and cash/bank reconciliation counts.
- **RBAC (Q20)**: System-level `Super Admin` + 6 Fund-level role templates (`Fund Admin`, `Fund Manager`, `Treasurer`, `Finance Officer`, `Committee Member`, `Auditor [Read-Only]`) backed by 18 granular `fund.*` permissions.
- **Documents & Reports (Q21)**: A4 Thai PDFs (Receipt, Deposit Statement, Loan Contract + Schedule) and 10 core reports exportable to PDF & `.xlsx`.
- **Reversal & Integrity (Q22, Q27)**: Strictly immutable transactions; **Maker-Checker Reversals** allowed only in open accounting periods, blocking negative deposit balances, blocking disbursement reversal after repayment, and enforcing **LIFO** repayment reversal. Protected by `Idempotency Key` + SQLite `IMMEDIATE` / PostgreSQL `SELECT FOR UPDATE`.
- **Cloud Sync & Web View (Q28)**: Full Desktop SQLite WAL + PostgreSQL Cloud Migration (`0008_community_fund.sql`) + Axum REST API + Web View.

---

## 2. Legal & Compliance Guardrails (Assumptions Requiring Verification)

- **Member-Only Scope (Confirmed)**: Only registered village residents enrolled as fund members may deposit or borrow.
- **Civil & Commercial Code Interest Ceiling (Assumption to Verify)**: Non-exempt community groups are generally subject to the 15% p.a. statutory interest cap. The UI and backend will display a clear warning whenever a loan product is configured above `15.00% p.a.`.
- **Tax & Bylaws (Assumption to Verify)**: Default deposit WHT is `0%`; committee should confirm tax rules and written bylaws authorizing pooled lending and penalty rates before live rollout.

---

## 3. Financial Engine Arithmetic Standards

- **Zero Floating-Point**: Monetary values stored as `i64` satang (`100 satang = 1.00 THB`); rates in basis points (`bps`) or exact decimal strings; calculations executed in Rust using `rust_decimal::Decimal` (`MidpointAwayFromZero`).
- **Double-Entry Invariant**: Every financial service call validates `SUM(debit_satang) == SUM(credit_satang) > 0` before committing.
- **Internal Account Codes**: `1010` Cash, `1020` Bank, `1200` Loan Principal Receivable, `1210` Accrued Loan Interest, `2010` Member Deposits, `2020` Accrued Deposit Interest Payable, `2030` Loan Advance Payment Liability, `3010` Fund Capital, `3020` Donations/Grants, `4010` Entry Fee Income, `4020` Loan Interest Income, `4030` Late Penalty Income, `5010` Deposit Interest Expense, `5020` Operating Expenses.

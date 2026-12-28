import type { FundFinancialSummaryDto, OperatingExpenseDto, ReconciliationDto } from "../types/fund";

export async function exportFundReportExcel(
  fundCode: string,
  summary: FundFinancialSummaryDto,
  expenses: OperatingExpenseDto[],
  reconciliations: ReconciliationDto[]
): Promise<string> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();

  const tbRows = summary.trial_balance.map((r) => ({
    "รหัสบัญชี": r.account_code,
    "ชื่อบัญชี": r.account_name,
    "เดบิต (บาท)": r.debit_satang / 100,
    "เครดิต (บาท)": r.credit_satang / 100,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tbRows), "TrialBalance");

  const expRows = expenses.map((e) => ({
    "เลขที่": e.expense_no,
    "วันที่": e.expense_date,
    "หมวดหมู่": e.category,
    "รายละเอียด": e.description,
    "บัญชีจ่าย": e.cash_account_name,
    "จำนวนเงิน (บาท)": e.amount_satang / 100,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expRows), "OperatingExpenses");

  const recRows = reconciliations.map((r) => ({
    "วันที่ตรวจนับ": r.reconcile_date,
    "บัญชี": r.cash_account_name,
    "ยอดในระบบ (บาท)": r.ledger_balance_satang / 100,
    "ยอดตรวจนับจริง (บาท)": r.counted_balance_satang / 100,
    "ผลต่าง (บาท)": r.variance_satang / 100,
    "หมายเหตุ": r.note,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(recRows), "Reconciliations");

  const filename = `fund_report_${fundCode}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(wb, filename);
  return filename;
}

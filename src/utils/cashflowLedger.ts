import { jakartaDateKey } from "./jakartaDates";

export type AccountType = "cash" | "qris" | "online";

export interface CashflowRow {
  date: string;
  rawDate: string;
  description: string;
  cashAmount: number;
  cashBalance: number;
  qrisAmount: number;
  qrisBalance: number;
  onlineAmount: number;
  onlineBalance: number;
  rowType: "opening" | "sales" | "discrepancy" | "expense" | "adjustment" | "closing";
  sourceAccount?: AccountType;
  expenseTimestamp?: Date;
  addedFromDashboardWeb?: boolean;
  isDiscrepancyConfirmed?: boolean;
  expenseId?: string;
  expenseAmount?: number;
  payrollWeekStart?: string;
}

export interface OpeningBalance {
  openingCash: number;
  openingQris: number;
  openingOnline: number;
}

export interface DailyFinancialReportData {
  date: string;
  month: string;
  systemSalesCash: number;
  systemSalesQris: number;
  systemSalesOnline: number;
  actualCash: number;
  actualQris: number;
  actualOnline: number;
  discrepancyCash: number;
  discrepancyQris: number;
  discrepancyOnline: number;
  closingCash: number;
  closingQris: number;
  closingOnline: number;
  isDiscrepancyConfirmed?: boolean;
  anchorCash?: number;
  anchorQris?: number;
  anchorOnline?: number;
}

export interface ExpenseData {
  id: string;
  amount: number;
  sourceAccount: string;
  category: string;
  timestamp: Date;
  payrollWeekStart?: string;
  addedFromDashboardWeb?: boolean;
}

function expenseDateKey(expense: ExpenseData): string {
  return jakartaDateKey(expense.timestamp);
}

function normalizeAccount(source: string): AccountType {
  const s = source.toLowerCase();
  if (s === "cash") return "cash";
  if (s === "qris") return "qris";
  if (s === "online") return "online";
  return "cash";
}

export function formatDayLabel(dateStr: string): string {
  const [yyyy, mm, dd] = dateStr.split("-");
  return `${parseInt(dd)}/${parseInt(mm)}/${yyyy}`;
}

// ---------------------------------------------------------------------------
// Row Builder
// ---------------------------------------------------------------------------

export function buildCashflowRows(
  reports: DailyFinancialReportData[],
  expenses: ExpenseData[],
  opening: OpeningBalance
): CashflowRow[] {
  const rows: CashflowRow[] = [];

  let cashBal = opening.openingCash;
  let qrisBal = opening.openingQris;
  let onlineBal = opening.openingOnline;

  // Opening Balance
  rows.push({
    date: "",
    rawDate: "",
    description: "Opening Balance",
    cashAmount: 0,
    cashBalance: cashBal,
    qrisAmount: 0,
    qrisBalance: qrisBal,
    onlineAmount: 0,
    onlineBalance: onlineBal,
    rowType: "opening",
  });

  // Group expenses by Jakarta date
  const expByDate: Record<string, ExpenseData[]> = {};
  for (const e of expenses) {
    const key = expenseDateKey(e);
    (expByDate[key] ??= []).push(e);
  }

  // Collect all unique dates
  const allDates = new Set<string>();
  for (const t of reports) allDates.add(t.date);
  for (const k of Object.keys(expByDate)) allDates.add(k);
  const sorted = Array.from(allDates).sort();
  const reportsByDate = new Map(reports.map((report) => [report.date, report]));

  for (const dateStr of sorted) {
    const txn = reportsByDate.get(dateStr);
    const dayExp = expByDate[dateStr] ?? [];
    let rowCount = 0;

    if (txn) {
      // Sales — always use system-recorded totals directly from the report.
      const sCash = txn.systemSalesCash;
      const sOnline = txn.systemSalesOnline;
      const sQris = txn.systemSalesQris;

      cashBal += sCash;
      qrisBal += sQris;
      onlineBal += sOnline;

      rows.push({
        date: rowCount === 0 ? formatDayLabel(dateStr) : "",
        rawDate: dateStr,
        description: "Sales",
        cashAmount: sCash,
        cashBalance: cashBal,
        qrisAmount: sQris,
        qrisBalance: qrisBal,
        onlineAmount: sOnline,
        onlineBalance: onlineBal,
        rowType: "sales",
      });
      rowCount++;

      // Discrepancy — read from stored fields
      const dCash = txn.discrepancyCash ?? 0;
      const dQris = txn.discrepancyQris ?? 0;
      const dOnline = txn.discrepancyOnline ?? 0;

      if (dCash !== 0 || dOnline !== 0 || dQris !== 0) {
        cashBal += dCash;
        qrisBal += dQris;
        onlineBal += dOnline;

        rows.push({
          date: rowCount === 0 ? formatDayLabel(dateStr) : "",
          rawDate: dateStr,
          description: "Discrepancy",
          cashAmount: dCash,
          cashBalance: cashBal,
          qrisAmount: dQris,
          qrisBalance: qrisBal,
          onlineAmount: dOnline,
          onlineBalance: onlineBal,
          rowType: "discrepancy",
          isDiscrepancyConfirmed: txn.isDiscrepancyConfirmed,
        });
        rowCount++;
      }

      // Anchor adjustment — per-account, dynamically computed against running balance
      const hasAnchor = txn.anchorCash !== undefined || txn.anchorQris !== undefined || txn.anchorOnline !== undefined;
      if (hasAnchor) {
        const adjCash = txn.anchorCash !== undefined ? txn.anchorCash - cashBal : 0;
        const adjQris = txn.anchorQris !== undefined ? txn.anchorQris - qrisBal : 0;
        const adjOnline = txn.anchorOnline !== undefined ? txn.anchorOnline - onlineBal : 0;

        if (txn.anchorCash !== undefined) cashBal = txn.anchorCash;
        if (txn.anchorQris !== undefined) qrisBal = txn.anchorQris;
        if (txn.anchorOnline !== undefined) onlineBal = txn.anchorOnline;

        rows.push({
          date: rowCount === 0 ? formatDayLabel(dateStr) : "",
          rawDate: dateStr,
          description: "Adjustment",
          cashAmount: adjCash,
          cashBalance: cashBal,
          qrisAmount: adjQris,
          qrisBalance: qrisBal,
          onlineAmount: adjOnline,
          onlineBalance: onlineBal,
          rowType: "adjustment",
        });
        rowCount++;
      }
    }

    // Individual expense rows
    for (const exp of dayExp) {
      const acct = normalizeAccount(exp.sourceAccount);
      const neg = -exp.amount;

      if (acct === "cash") cashBal += neg;
      if (acct === "qris") qrisBal += neg;
      if (acct === "online") onlineBal += neg;

      rows.push({
        date: rowCount === 0 ? formatDayLabel(dateStr) : "",
        rawDate: dateStr,
        description: exp.category,
        cashAmount: acct === "cash" ? neg : 0,
        cashBalance: cashBal,
        qrisAmount: acct === "qris" ? neg : 0,
        qrisBalance: qrisBal,
        onlineAmount: acct === "online" ? neg : 0,
        onlineBalance: onlineBal,
        rowType: "expense",
        sourceAccount: acct,
        expenseTimestamp: exp.timestamp,
        addedFromDashboardWeb: exp.addedFromDashboardWeb,
        expenseId: exp.id,
        expenseAmount: exp.amount,
        payrollWeekStart: exp.payrollWeekStart,
      });
      rowCount++;
    }
  }

  // Closing Balance
  rows.push({
    date: "",
    rawDate: "",
    description: "Closing Balance",
    cashAmount: 0,
    cashBalance: cashBal,
    qrisAmount: 0,
    qrisBalance: qrisBal,
    onlineAmount: 0,
    onlineBalance: onlineBal,
    rowType: "closing",
  });

  return rows;
}

export function cashflowClosingsByDate(rows: CashflowRow[]) {
  const closings = new Map<string, CashflowRow>();
  for (const row of rows) {
    if (row.rawDate) closings.set(row.rawDate, row);
  }
  return closings;
}

import {
  Firestore,
  collection,
  query,
  where,
  getDocs,
  doc,
  documentId,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  deleteField,
  orderBy,
  limit,
  Timestamp,
} from "firebase/firestore";
import { getCollectionPath, isTestingModeEnabled } from "./testingMode";
import { jakartaDateKey, jakartaMidnight, offsetMonth } from "./jakartaDates";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import {
  buildCashflowRows,
  cashflowClosingsByDate,
  formatDayLabel,
  type AccountType,
  type CashflowRow,
  type DailyFinancialReportData,
  type ExpenseData,
  type OpeningBalance,
} from "./cashflowLedger";

export { buildCashflowRows, formatDayLabel };
export type { AccountType, CashflowRow, DailyFinancialReportData, ExpenseData, OpeningBalance };

// ---------------------------------------------------------------------------
// Firestore Queries
// ---------------------------------------------------------------------------

export async function fetchAvailableMonths(db: Firestore, testing = isTestingModeEnabled()): Promise<string[]> {
  const ref = collection(db, getCollectionPath("MonthlyFinancialReport", testing));
  const snapshot = await getDocs(ref);
  const months: string[] = [];
  snapshot.forEach((d) => months.push(d.id));

  const now = new Date();
  const jakarta = new Date(
    now.toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
  );
  const current = `${jakarta.getFullYear()}-${String(jakarta.getMonth() + 1).padStart(2, "0")}`;
  if (!months.includes(current)) months.push(current);

  months.sort((a, b) => b.localeCompare(a));
  return months;
}

export function formatMonthLabel(monthId: string): string {
  const [yearStr, monthStr] = monthId.split("-");
  const date = new Date(parseInt(yearStr), parseInt(monthStr) - 1, 1);
  const label = date.toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  const now = new Date();
  const jakarta = new Date(
    now.toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
  );
  const current = `${jakarta.getFullYear()}-${String(jakarta.getMonth() + 1).padStart(2, "0")}`;
  return monthId === current ? `${label} (ongoing)` : label;
}

export async function fetchDailyFinancialReportsForMonth(
  db: Firestore,
  monthId: string,
  testing = isTestingModeEnabled()
): Promise<DailyFinancialReportData[]> {
  const ref = collection(db, getCollectionPath("DailyFinancialReport", testing));
  const q = query(ref, where("month", "==", monthId), orderBy("date", "asc"));
  const snapshot = await getDocs(q);

  const results: DailyFinancialReportData[] = [];
  snapshot.forEach((d) => {
    const data = d.data();
    results.push({
      date: d.id,
      month: data.month ?? monthId,
      systemSalesCash: data.systemSalesCash ?? 0,
      systemSalesQris: data.systemSalesQris ?? 0,
      systemSalesOnline: data.systemSalesOnline ?? 0,
      actualCash: data.actualCash ?? 0,
      actualQris: data.actualQris ?? 0,
      actualOnline: data.actualOnline ?? 0,
      discrepancyCash: data.discrepancyCash ?? 0,
      discrepancyQris: data.discrepancyQris ?? 0,
      discrepancyOnline: data.discrepancyOnline ?? 0,
      closingCash: data.closingCash ?? 0,
      closingQris: data.closingQris ?? 0,
      closingOnline: data.closingOnline ?? 0,
      isDiscrepancyConfirmed: data.isDiscrepancyConfirmed ?? false,
      anchorCash: data.anchorCash,
      anchorQris: data.anchorQris,
      anchorOnline: data.anchorOnline,
    });
  });
  return results;
}

export async function fetchExpensesForMonth(
  db: Firestore,
  monthId: string,
  testing = isTestingModeEnabled()
): Promise<ExpenseData[]> {
  const startUTC = jakartaMidnight(`${monthId}-01`);
  const endUTC = jakartaMidnight(`${offsetMonth(monthId, 1)}-01`);

  const ref = collection(db, getCollectionPath("Expenses", testing));
  const q = query(
    ref,
    where("timestamp", ">=", Timestamp.fromDate(startUTC)),
    where("timestamp", "<", Timestamp.fromDate(endUTC)),
    orderBy("timestamp", "asc")
  );
  const snapshot = await getDocs(q);

  const results: ExpenseData[] = [];
  snapshot.forEach((d) => {
    const data = d.data();
    results.push({
      id: d.id,
      amount: data.amount ?? 0,
      sourceAccount: data.sourceAccount ?? "",
      category: data.category ?? "Unknown",
      timestamp: data.timestamp?.toDate() ?? new Date(),
      addedFromDashboardWeb: data.addedFromDashboardWeb ?? false,
      payrollWeekStart: typeof data.payrollWeekStart === "string" ? data.payrollWeekStart : undefined,
    });
  });
  return results;
}

async function fetchExplicitOpening(db: Firestore, monthId: string, testing: boolean) {
  const snapshot = await getDoc(doc(db, getCollectionPath("CashflowSettings", testing), monthId));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  return {
    openingCash: data.openingCash ?? 0,
    openingQris: data.openingQris ?? 0,
    openingOnline: data.openingOnline ?? 0,
  } satisfies OpeningBalance;
}

async function fetchPreviousReportOpening(db: Firestore, monthId: string, testing: boolean) {
  const reports = collection(db, getCollectionPath("DailyFinancialReport", testing));
  const snapshot = await getDocs(query(
    reports, where("month", "==", offsetMonth(monthId, -1)), orderBy("date", "desc"), limit(1),
  ));
  const data = snapshot.docs[0]?.data();
  return {
    openingCash: data?.closingCash ?? 0,
    openingQris: data?.closingQris ?? 0,
    openingOnline: data?.closingOnline ?? 0,
  } satisfies OpeningBalance;
}

export async function fetchOpeningBalance(
  db: Firestore, monthId: string, testing = isTestingModeEnabled(),
): Promise<OpeningBalance> {
  const explicit = await fetchExplicitOpening(db, monthId, testing);
  if (explicit) return explicit;

  const expenses = collection(db, getCollectionPath("Expenses", testing));
  const [baseline, payroll] = await Promise.all([
    fetchPreviousReportOpening(db, monthId, testing),
    getDocs(query(expenses, where(documentId(), ">=", "payroll-"), where(documentId(), "<", "payroll."), limit(1))),
  ]);
  const firstExpense = payroll.docs[0]?.data().timestamp?.toDate();
  if (!firstExpense) return baseline;

  // Payroll can fall on a date with no closing report, including the last day of a month.
  // Rebuild the cash carry from the ledger so opening balances include those outflows.
  const periods: string[] = [];
  const firstMonth = jakartaDateKey(firstExpense).slice(0, 7);
  for (let month = firstMonth; month < monthId; month = offsetMonth(month, 1)) periods.push(month);
  if (!periods.length) return baseline;

  const carried = await fetchPreviousReportOpening(db, firstMonth, testing);
  for (const month of periods) {
    const [opening, reports, monthExpenses] = await Promise.all([
      fetchExplicitOpening(db, month, testing),
      fetchDailyFinancialReportsForMonth(db, month, testing),
      fetchExpensesForMonth(db, month, testing),
    ]);
    const rows = buildCashflowRows(reports, monthExpenses, {
      ...carried, openingCash: opening?.openingCash ?? carried.openingCash,
    });
    carried.openingCash = rows[rows.length - 1].cashBalance;
  }
  return { ...baseline, openingCash: carried.openingCash };
}

export async function saveOpeningBalance(
  db: Firestore,
  monthId: string,
  balance: OpeningBalance,
  syncTransactions: boolean = false
): Promise<void> {
  const settingsRef = doc(
    db,
    getCollectionPath("CashflowSettings"),
    monthId
  );
  await setDoc(settingsRef, balance, { merge: true });

  if (syncTransactions) {
    await syncDailyFinancialReportsWithOpeningBalance(db, monthId, balance);
  }
}

/**
 * Recalculates all closingCash, closingQris, and closingOnline values for a month
 * based on a new opening balance and updates the DailyFinancialReport documents.
 */
export async function syncDailyFinancialReportsWithOpeningBalance(
  db: Firestore,
  monthId: string,
  opening: OpeningBalance
): Promise<void> {
  const testing = isTestingModeEnabled();
  const [reports, expenses] = await Promise.all([
    fetchDailyFinancialReportsForMonth(db, monthId, testing),
    fetchExpensesForMonth(db, monthId, testing),
  ]);
  const closings = cashflowClosingsByDate(buildCashflowRows(reports, expenses, opening));
  const batch = writeBatch(db);
  const dailyRef = collection(db, getCollectionPath("DailyFinancialReport", testing));
  let changed = false;
  for (const report of reports) {
    const closing = closings.get(report.date);
    if (!closing || (closing.cashBalance === report.closingCash
      && closing.qrisBalance === report.closingQris
      && closing.onlineBalance === report.closingOnline)) continue;
    batch.update(doc(dailyRef, report.date), {
      closingCash: closing.cashBalance,
      closingQris: closing.qrisBalance,
      closingOnline: closing.onlineBalance,
    });
    changed = true;
  }
  if (changed) await batch.commit();
}

export function createJakartaTimestamp(
  dateStr: string,
  originalTimestamp?: Date
): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const now = new Date();
  const refDate = originalTimestamp ?? now;
  const jkt = new Date(
    refDate.toLocaleString("en-US", { timeZone: "Asia/Jakarta" })
  );
  const hours = jkt.getHours();
  const minutes = jkt.getMinutes();
  const seconds = jkt.getSeconds();

  // Jakarta is UTC+7 (7 hours ahead of UTC)
  return new Date(Date.UTC(y, m - 1, d, hours, minutes, seconds) - 7 * 3600 * 1000);
}

export async function addExpense(
  db: Firestore,
  data: {
    amount: number;
    category: string;
    sourceAccount: string;
    canteenId?: string;
    dateStr?: string;
  }
): Promise<void> {
  const ref = collection(db, getCollectionPath("Expenses"));
  const ts = data.dateStr
    ? Timestamp.fromDate(createJakartaTimestamp(data.dateStr))
    : Timestamp.now();
  await addDoc(ref, {
    amount: data.amount,
    category: data.category,
    sourceAccount: data.sourceAccount,
    canteenId: data.canteenId ?? "canteen375_plazaUnipdu",
    timestamp: ts,
    addedFromDashboardWeb: true,
  });
}

export async function updateExpense(
  db: Firestore,
  expenseId: string,
  data: {
    amount: number;
    category: string;
    sourceAccount: string;
    dateStr?: string;
    originalTimestamp?: Date;
  }
): Promise<void> {
  const ref = doc(db, getCollectionPath("Expenses"), expenseId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: Record<string, any> = {
    amount: data.amount,
    category: data.category,
    sourceAccount: data.sourceAccount,
    lastEditedFromDashboard: true,
  };

  if (data.dateStr) {
    const newDate = createJakartaTimestamp(data.dateStr, data.originalTimestamp);
    updates.timestamp = Timestamp.fromDate(newDate);
  }

  await updateDoc(ref, updates);
}

export async function deleteExpense(
  db: Firestore,
  expenseId: string
): Promise<void> {
  const ref = doc(db, getCollectionPath("Expenses"), expenseId);
  await deleteDoc(ref);
}

// ---------------------------------------------------------------------------
// Discrepancy Confirm / Reject / Undo
// ---------------------------------------------------------------------------

export async function confirmDiscrepancy(
  db: Firestore,
  dateStr: string
): Promise<void> {
  const dailyRef = doc(db, getCollectionPath("DailyFinancialReport"), dateStr);
  
  const batch = writeBatch(db);
  batch.update(dailyRef, {
    isDiscrepancyConfirmed: true,
  });

  await batch.commit();
}

export async function rejectDiscrepancy(
  db: Firestore,
  dateStr: string,
  editedActuals: { cash: number; qris: number; online: number }
): Promise<void> {
  const dailyRef = doc(db, getCollectionPath("DailyFinancialReport"), dateStr);
  const snap = await getDoc(dailyRef);
  if (!snap.exists()) throw new Error(`DailyFinancialReport/${dateStr} not found`);

  const data = snap.data();
  const totalCash = data.systemSalesCash ?? 0;
  const totalQris = data.systemSalesQris ?? 0;
  const expensesCash = data.expensesCash ?? 0;
  const expensesQris = data.expensesQris ?? 0;

  const deltaCash = editedActuals.cash - (totalCash - expensesCash);
  const deltaQris = editedActuals.qris - (totalQris - expensesQris);

  const batch = writeBatch(db);

  batch.update(dailyRef, {
    isDiscrepancyConfirmed: true,
    actualCash: editedActuals.cash,
    actualQris: editedActuals.qris,
    discrepancyCash: deltaCash,
    discrepancyQris: deltaQris,
    // online actual and discrepancy remain unchanged
  });

  await batch.commit();
}

export async function anchorBalance(
  db: Firestore,
  dateStr: string,
  anchors: { cash?: number; qris?: number; online?: number }
): Promise<void> {
  const dailyRef = doc(db, getCollectionPath("DailyFinancialReport"), dateStr);
  const snap = await getDoc(dailyRef);
  if (!snap.exists()) throw new Error(`DailyFinancialReport/${dateStr} not found`);

  const data = snap.data();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: Record<string, any> = {};

  if (anchors.cash !== undefined) {
    updates.anchorCash = anchors.cash;
    updates.preAnchorClosingCash = data.closingCash ?? 0;
    updates.closingCash = anchors.cash;
  }
  if (anchors.qris !== undefined) {
    updates.anchorQris = anchors.qris;
    updates.preAnchorClosingQris = data.closingQris ?? 0;
    updates.closingQris = anchors.qris;
  }
  if (anchors.online !== undefined) {
    updates.anchorOnline = anchors.online;
    updates.preAnchorClosingOnline = data.closingOnline ?? 0;
    updates.closingOnline = anchors.online;
  }

  const batch = writeBatch(db);
  batch.update(dailyRef, updates);
  await batch.commit();
}

export async function undoAnchor(
  db: Firestore,
  dateStr: string
): Promise<void> {
  const dailyRef = doc(db, getCollectionPath("DailyFinancialReport"), dateStr);
  const snap = await getDoc(dailyRef);
  if (!snap.exists()) throw new Error(`DailyFinancialReport/${dateStr} not found`);

  const data = snap.data();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates: Record<string, any> = {};

  if (data.anchorCash !== undefined) {
    updates.closingCash = data.preAnchorClosingCash ?? data.closingCash;
    updates.anchorCash = deleteField();
    updates.preAnchorClosingCash = deleteField();
  }
  if (data.anchorQris !== undefined) {
    updates.closingQris = data.preAnchorClosingQris ?? data.closingQris;
    updates.anchorQris = deleteField();
    updates.preAnchorClosingQris = deleteField();
  }
  if (data.anchorOnline !== undefined) {
    updates.closingOnline = data.preAnchorClosingOnline ?? data.closingOnline;
    updates.anchorOnline = deleteField();
    updates.preAnchorClosingOnline = deleteField();
  }

  if (Object.keys(updates).length === 0) return;

  const batch = writeBatch(db);
  batch.update(dailyRef, updates);
  await batch.commit();
}

export async function undoDiscrepancyConfirmation(
  db: Firestore,
  dateStr: string
): Promise<void> {
  const dailyRef = doc(db, getCollectionPath("DailyFinancialReport"), dateStr);
  const snap = await getDoc(dailyRef);
  if (!snap.exists()) throw new Error(`DailyFinancialReport/${dateStr} not found`);

  const data = snap.data();
  const batch = writeBatch(db);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dailyUpdates: Record<string, any> = {
    isDiscrepancyConfirmed: deleteField(),
  };

  // Restore original actuals + discrepancy if they were overridden during reject
  // Assuming if we reject in the new model, we might still store the original values if needed.
  // But for now, we just un-confirm it. If we need to revert the exact inputted actuals,
  // we could store 'originalActualCash' just like before.
  if (data.originalActualCash !== undefined) {
    dailyUpdates.actualCash = data.originalActualCash;
    dailyUpdates.actualQris = data.originalActualQris;
    dailyUpdates.originalActualCash = deleteField();
    dailyUpdates.originalActualQris = deleteField();
  }
  if (data.originalDiscrepancyCash !== undefined) {
    dailyUpdates.discrepancyCash = data.originalDiscrepancyCash;
    dailyUpdates.discrepancyQris = data.originalDiscrepancyQris;
    dailyUpdates.originalDiscrepancyCash = deleteField();
    dailyUpdates.originalDiscrepancyQris = deleteField();
  }

  batch.update(dailyRef, dailyUpdates);
  await batch.commit();
}

export async function fetchMonthsWithUnconfirmedDiscrepancies(
  db: Firestore
): Promise<Set<string>> {
  const ref = collection(db, getCollectionPath("DailyFinancialReport"));
  const snapshot = await getDocs(ref);
  const months = new Set<string>();

  snapshot.forEach((d) => {
    const data = d.data();
    if (data.isDiscrepancyConfirmed === true) return;

    const dCash = data.discrepancyCash ?? 0;
    const dQris = data.discrepancyQris ?? 0;
    const dOnline = data.discrepancyOnline ?? 0;

    if (dCash !== 0 || dQris !== 0 || dOnline !== 0) {
      const [yyyy, mm] = d.id.split("-");
      months.add(`${yyyy}-${mm}`);
    }
  });

  return months;
}

// ---------------------------------------------------------------------------
// Account Filter
// ---------------------------------------------------------------------------

export function filterRowsByAccount(
  rows: CashflowRow[],
  account: AccountType
): CashflowRow[] {
  return rows.filter((r) => {
    if (r.rowType === "opening" || r.rowType === "closing" || r.rowType === "sales" || r.rowType === "adjustment")
      return true;
    if (r.rowType === "discrepancy") {
      if (account === "cash") return r.cashAmount !== 0;
      if (account === "qris") return r.qrisAmount !== 0;
      if (account === "online") return r.onlineAmount !== 0;
    }
    if (r.rowType === "expense") return r.sourceAccount === account;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Currency Formatting
// ---------------------------------------------------------------------------

export function fmtAmount(n: number): string {
  if (n === 0) return "0";
  return new Intl.NumberFormat("id-ID").format(n);
}

// ---------------------------------------------------------------------------
// PDF Generation
// ---------------------------------------------------------------------------

export function generateCashflowPDF(
  rows: CashflowRow[],
  monthLabel: string
): void {
  const cleanLabel = monthLabel.replace(" (ongoing)", "");
  const pdf = new jsPDF({ orientation: "landscape" });

  // Title
  pdf.setFontSize(18);
  pdf.setFont("helvetica", "bold");
  pdf.text(`Cashflow Statement`, 14, 16);
  pdf.setFontSize(12);
  pdf.setFont("helvetica", "normal");
  pdf.text(cleanLabel, 14, 23);
  pdf.setFontSize(8);
  pdf.setTextColor(120, 120, 120);
  pdf.text(
    `Generated ${new Date().toLocaleDateString("en-US", { dateStyle: "long" })}`,
    14,
    29
  );
  pdf.setTextColor(0, 0, 0);

  const head = [
    [
      { content: "Date", rowSpan: 2 },
      { content: "Description", rowSpan: 2 },
      { content: "Cash", colSpan: 2 },
      { content: "QRIS", colSpan: 2 },
      { content: "Online", colSpan: 2 },
    ],
    ["Amount", "Balance", "Amount", "Balance", "Amount", "Balance"],
  ];

  const fmtPdfAmt = (n: number) => {
    if (n === 0) return "";
    const prefix = n > 0 ? "+" : "";
    return `${prefix}${fmtAmount(n)}`;
  };

  const body = rows.map((r) => {
    const isHighlight = r.rowType === "opening" || r.rowType === "closing";
    return [
      r.date,
      r.description,
      isHighlight ? "" : fmtPdfAmt(r.cashAmount),
      fmtAmount(r.cashBalance),
      isHighlight ? "" : fmtPdfAmt(r.qrisAmount),
      fmtAmount(r.qrisBalance),
      isHighlight ? "" : fmtPdfAmt(r.onlineAmount),
      fmtAmount(r.onlineBalance),
    ];
  });

  autoTable(pdf, {
    head,
    body,
    startY: 34,
    theme: "grid",
    styles: { fontSize: 8, cellPadding: { top: 3, bottom: 3, left: 4, right: 4 }, textColor: [30, 30, 30], lineColor: [209, 213, 219], lineWidth: 0.3 },
    headStyles: {
      fillColor: [31, 41, 55],
      textColor: [209, 213, 219],
      fontStyle: "bold",
      halign: "center",
      fontSize: 8,
      lineColor: [55, 65, 81],
      lineWidth: 0.4,
    },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: "bold" },
      1: { cellWidth: 48 },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
      7: { halign: "right" },
    },
    alternateRowStyles: { fillColor: [249, 250, 251] },
    didParseCell: (data) => {
      if (data.section !== "body") return;
      const row = rows[data.row.index];
      if (!row) return;

      if (row.rowType === "opening") {
        data.cell.styles.fillColor = [248, 250, 252];
        data.cell.styles.fontStyle = "bold";
      } else if (row.rowType === "adjustment") {
        data.cell.styles.fillColor = [239, 246, 255]; // blue-50
      } else if (row.rowType === "closing") {
        data.cell.styles.fillColor = [203, 213, 225]; // slate-300
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.lineWidth = 0.5;
        data.cell.styles.lineColor = [100, 116, 139];
        data.cell.styles.fontSize = 9;
      }

      // Semantic amount colors
      if (data.column.index >= 2 && data.column.index % 2 === 0) {
        const val =
          data.column.index === 2 ? row.cashAmount :
          data.column.index === 4 ? row.qrisAmount :
          row.onlineAmount;
        if (val < 0) data.cell.styles.textColor = [239, 68, 68];
        else if (val > 0) data.cell.styles.textColor = [16, 185, 129];
        else data.cell.styles.textColor = [148, 163, 184];
      }

      // Balance columns — lighter for normal rows, bold for closing
      if (data.column.index >= 2 && data.column.index % 2 === 1) {
        const bal =
          data.column.index === 3 ? row.cashBalance :
          data.column.index === 5 ? row.qrisBalance :
          row.onlineBalance;
        if (row.rowType === "closing") {
          data.cell.styles.textColor = bal < 0 ? [239, 68, 68] : [30, 30, 30];
          data.cell.styles.fontStyle = "bold";
        } else {
          data.cell.styles.textColor = bal < 0 ? [248, 113, 113] : [148, 163, 184]; // lighter
          data.cell.styles.fontSize = 7;
        }
      }

      // Thick left border on account group separators (cols 2, 4, 6)
      if (data.column.index === 2 || data.column.index === 4 || data.column.index === 6) {
        data.cell.styles.lineWidth = { top: 0.3, bottom: 0.3, left: 1, right: 0.3 };
      }
    },
  });

  const safeName = cleanLabel.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
  pdf.save(`cashflow-${safeName}.pdf`);
}

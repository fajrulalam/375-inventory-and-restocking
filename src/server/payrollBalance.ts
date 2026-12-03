import {
  buildCashflowRows, cashflowClosingsByDate,
  type DailyFinancialReportData, type ExpenseData,
} from "../utils/cashflowLedger";
import { jakartaDateKey, jakartaMidnight, offsetMonth } from "../utils/jakartaDates";
import { fieldFilter, PayrollFirestore, type PayrollDocument } from "./payrollFirestore";
import { finalizedView } from "./weeklyPayroll";

function amount(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function reportRange(db: PayrollFirestore, month: string) {
  return [
    fieldFilter("__name__", "GREATER_THAN_OR_EQUAL", { referenceValue: db.name("DailyFinancialReport", `${month}-01`) }),
    fieldFilter("__name__", "LESS_THAN", { referenceValue: db.name("DailyFinancialReport", `${offsetMonth(month, 1)}-01`) }),
  ];
}

function toReport({ id, data }: PayrollDocument): DailyFinancialReportData {
  return {
    date: id, month: id.slice(0, 7),
    systemSalesCash: amount(data.systemSalesCash), systemSalesQris: 0, systemSalesOnline: 0,
    actualCash: 0, actualQris: 0, actualOnline: 0,
    discrepancyCash: amount(data.discrepancyCash), discrepancyQris: 0, discrepancyOnline: 0,
    closingCash: amount(data.closingCash), closingQris: 0, closingOnline: 0,
    anchorCash: typeof data.anchorCash === "number" ? data.anchorCash : undefined,
  };
}

function toExpense({ id, data }: PayrollDocument): ExpenseData {
  return {
    id, amount: amount(data.amount),
    sourceAccount: typeof data.sourceAccount === "string" ? data.sourceAccount : "",
    category: typeof data.category === "string" ? data.category : "",
    timestamp: new Date(String(data.timestamp)),
  };
}

export async function syncPayrollBalance(db: PayrollFirestore, weekStart: string) {
  const weekName = db.name("PayrollWeeks", weekStart);
  const weeks = await db.get([weekName]);
  const paid = finalizedView(weeks.get(weekName)?.data);
  if (!paid?.expenseId || !paid.balanceSyncPending) return paid;

  const firstExpenses = await db.query("Expenses", {
    filters: [
      fieldFilter("__name__", "GREATER_THAN_OR_EQUAL", { referenceValue: db.name("Expenses", "payroll-") }),
      fieldFilter("__name__", "LESS_THAN", { referenceValue: db.name("Expenses", "payroll.") }),
    ],
    order: "__name__", limit: 1, select: ["timestamp"],
  });
  if (!firstExpenses.length) throw new Error("Finalized payroll expense is missing");
  const firstMonth = jakartaDateKey(new Date(String(firstExpenses[0].data.timestamp))).slice(0, 7);
  const lastMonth = jakartaDateKey().slice(0, 7);
  const baseline = await db.query("DailyFinancialReport", {
    filters: reportRange(db, offsetMonth(firstMonth, -1)),
    order: "__name__", select: ["closingCash"],
  });

  let carried = amount(baseline[baseline.length - 1]?.data.closingCash);
  let hasReportAfterPayment = false;
  for (let month = firstMonth; month <= lastMonth; month = offsetMonth(month, 1)) {
    const openingName = db.name("CashflowSettings", month);
    const period = await db.transact(async (transaction) => {
      const [settings, reportDocs, expenseDocs] = await Promise.all([
        db.get([openingName], transaction, ["openingCash"]),
        db.query("DailyFinancialReport", {
          filters: reportRange(db, month), order: "__name__", select: [
            "systemSalesCash", "discrepancyCash", "closingCash", "anchorCash",
          ], transaction,
        }),
        db.query("Expenses", {
          filters: [
            fieldFilter("timestamp", "GREATER_THAN_OR_EQUAL", { timestampValue: jakartaMidnight(`${month}-01`).toISOString() }),
            fieldFilter("timestamp", "LESS_THAN", { timestampValue: jakartaMidnight(`${offsetMonth(month, 1)}-01`).toISOString() }),
          ],
          order: "timestamp", select: ["amount", "sourceAccount", "category", "timestamp"], transaction,
        }),
      ]);
      const openingCash = settings.has(openingName) ? amount(settings.get(openingName)?.data.openingCash) : carried;
      const reports = reportDocs.map(toReport);
      const rows = buildCashflowRows(reports, expenseDocs.map(toExpense), { openingCash, openingQris: 0, openingOnline: 0 });
      const closings = cashflowClosingsByDate(rows);
      const writes = reportDocs.flatMap(({ name, id, data }) => {
        const closing = closings.get(id);
        return id >= paid.paymentDate && closing && closing.cashBalance !== data.closingCash
          ? [db.write(name, { closingCash: closing.cashBalance }, true)] : [];
      });
      return {
        result: {
          closingCash: rows[rows.length - 1].cashBalance,
          hasReportAfterPayment: reports.some(({ date }) => date >= paid.paymentDate),
        },
        writes,
      };
    });
    carried = period.closingCash;
    hasReportAfterPayment ||= period.hasReportAfterPayment;
  }
  if (!hasReportAfterPayment) return paid;

  return db.transact(async (transaction) => {
    const current = finalizedView((await db.get([weekName], transaction)).get(weekName)?.data);
    if (!current) throw new Error("Finalized payroll record is missing");
    return {
      result: { ...current, balanceSyncPending: false },
      writes: current.balanceSyncPending ? [db.write(weekName, { balanceSyncPending: false }, true)] : [],
    };
  });
}

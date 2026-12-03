import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCashflowRows, cashflowClosingsByDate, type DailyFinancialReportData } from "../src/utils/cashflowLedger";
import { jakartaDateKey, jakartaMidnight, offsetDate } from "../src/utils/jakartaDates";
import {
  calculatePayroll, FIRST_PAYROLL_WEEK, PAYROLL_EMPLOYEES, workweekDates,
  type PayrollDraft, type PayrollSale,
} from "../src/utils/payroll";

const dates = workweekDates(FIRST_PAYROLL_WEEK);
const sales: PayrollSale[] = [999_999, 1_000_000, 1_500_000, 0, 1_100_000, 250_000, 0]
  .map((gross, index) => ({ date: dates[index], status: "recorded", gross }));
const noExceptions: PayrollDraft = { exceptions: [], zeroSalesDates: [] };

test("default attendance earns the extra day and applies the threshold to each POS sales day", () => {
  const result = calculatePayroll(noExceptions, sales);
  assert.equal(result.employees.length, 6);
  assert(result.employees.every((employee) => employee.fullDays === 7 && employee.bonusDays === 3));
  assert.equal(result.employees[0].wages, 400_000);
  assert.equal(result.employees[0].total, 445_000);
});

test("partial attendance earns just the wage, and an absence removes the wage and extra day", () => {
  const result = calculatePayroll({
    ...noExceptions,
    exceptions: [
      { employeeId: "amel", date: dates[1], status: "partial" },
      { employeeId: "amel", date: dates[6], status: "absent" },
    ],
  }, sales);
  const amel = result.employees[0];
  assert.equal(amel.paidDays, 6);
  assert.equal(amel.extraDays, 0);
  assert.equal(amel.wages, 300_000);
  assert.equal(amel.bonus, 30_000);
  assert.equal(amel.total, 330_000);
});

test("only a missing full-attendance day needs confirmation, and invalid totals remain visible", () => {
  const data: PayrollSale[] = [
    { date: dates[0], status: "missing" },
    { date: dates[1], status: "invalid" },
    ...sales.slice(2),
  ];
  const initial = calculatePayroll(noExceptions, data);
  assert.deepEqual(initial.requiresZeroConfirmation, [dates[0]]);
  assert.deepEqual(initial.invalidSalesDates, [dates[1]]);
  assert.deepEqual(calculatePayroll({ ...noExceptions, zeroSalesDates: [dates[0]] }, data).requiresZeroConfirmation, []);

  const exceptions = PAYROLL_EMPLOYEES.flatMap(({ id }) => dates.map((date) =>
    ({ employeeId: id, date, status: "absent" as const })));
  const allAbsent = calculatePayroll({ exceptions, zeroSalesDates: [] }, data);
  assert.equal(allAbsent.total, 0);
  assert.deepEqual(allAbsent.requiresZeroConfirmation, []);
});

test("the scheduled Monday follows the Jakarta workweek into December", () => {
  const payDate = offsetDate(FIRST_PAYROLL_WEEK, 7);
  assert.equal(payDate, "2026-12-07");
  assert.equal(jakartaMidnight(payDate).toISOString(), "2026-12-06T17:00:00.000Z");
  assert.equal(jakartaDateKey(jakartaMidnight(payDate)), payDate);
});

test("a payroll expense on an unreported month-end flows into the next month's cash balance", () => {
  const opening = { openingCash: 4_000_000, openingQris: 100_000, openingOnline: 90_000 };
  const expense = {
    id: "payroll-2026-11-23", amount: 2_795_000, sourceAccount: "cash", category: "Gaji Mingguan",
    timestamp: jakartaMidnight("2026-11-30"), payrollWeekStart: "2026-11-23",
  };
  const rows = buildCashflowRows([], [expense], opening);
  assert.equal(rows[1].rawDate, "2026-11-30");
  assert.equal(rows[1].payrollWeekStart, "2026-11-23");
  assert.equal(rows[1].cashAmount, -2_795_000);
  assert.equal(rows[2].cashBalance, 1_205_000);

  const report: DailyFinancialReportData = {
    date: "2026-12-01", month: "2026-12",
    systemSalesCash: 500_000, systemSalesQris: 0, systemSalesOnline: 0,
    actualCash: 0, actualQris: 0, actualOnline: 0,
    discrepancyCash: 0, discrepancyQris: 0, discrepancyOnline: 0,
    closingCash: 0, closingQris: 0, closingOnline: 0,
  };
  const nextRows = buildCashflowRows([report], [], { ...opening, openingCash: rows[2].cashBalance });
  const closing = cashflowClosingsByDate(nextRows).get(report.date);
  assert.equal(closing?.cashBalance, 1_705_000);
  assert.equal(closing?.qrisBalance, opening.openingQris);
  assert.equal(closing?.onlineBalance, opening.openingOnline);
});

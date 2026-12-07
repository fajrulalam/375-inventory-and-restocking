import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCashflowRows, cashflowClosingsByDate, type DailyFinancialReportData } from "../src/utils/cashflowLedger";
import { finalizedView, readDraft } from "../src/server/weeklyPayroll";
import { jakartaDateKey, jakartaMidnight, offsetDate } from "../src/utils/jakartaDates";
import {
  calculatePayroll, FIRST_PAYROLL_WEEK, PAYROLL_EMPLOYEES, workweekDates,
  type PayrollDraft, type PayrollSale,
} from "../src/utils/payroll";

const dates = workweekDates(FIRST_PAYROLL_WEEK);
const sales: PayrollSale[] = [999_999, 1_000_000, 1_500_000, 0, 1_100_000, 250_000, 0]
  .map((gross, index) => ({ date: dates[index], status: "recorded", gross }));
const noExceptions: PayrollDraft = { exceptions: [], zeroSalesDates: [], idaExtraHours: 0, sitiExtraHours: 0 };

test("default attendance earns the extra day and applies the threshold to each POS sales day", () => {
  const result = calculatePayroll(noExceptions, sales);
  assert.equal(result.employees.length, 6);
  assert(result.employees.every((employee) => employee.fullDays === 7 && employee.bonusDays === 3));
  assert.equal(result.employees[0].wages, 400_000);
  assert.equal(result.employees[0].total, 445_000);
});

test("a partial day earns the wage and counts toward six paid days, with no sales bonus for that day", () => {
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
  assert.equal(amel.bonus, 45_000);
  assert.equal(amel.total, 345_000);
});

test("the screenshot week includes the six-day adjustments and Ida's extra hours", () => {
  const exceptions = PAYROLL_EMPLOYEES
    .filter(({ id }) => id !== "widya" && id !== "ida")
    .map(({ id }) => ({ employeeId: id, date: dates[0], status: "absent" as const }));
  const screenshotSales: PayrollSale[] = dates.map((date, index) => ({
    date, status: "recorded", gross: index < 6 ? 1_000_000 : 999_999,
  }));
  const draft = { ...noExceptions, exceptions };
  const result = calculatePayroll(draft, screenshotSales);
  assert.deepEqual(result.employees.map(({ total }) => total), [
    390_000, 490_000, 390_000, 465_000, 530_000, 490_000,
  ]);
  assert.deepEqual(result.employees.map(({ extraDays }) => extraDays), [0, 1, 0, 0.5, 0.5, 1]);
  assert.equal(result.total, 2_755_000);

  const twoExtraHours = calculatePayroll({ ...draft, idaExtraHours: 2 }, screenshotSales);
  assert.equal(twoExtraHours.employees.find(({ employeeId }) => employeeId === "ida")?.wages, 430_000);
  assert.equal(twoExtraHours.total, 2_785_000);
});

test("Siti's extra hours are added to her bonuses alongside the six-day wage adjustment", () => {
  const draft: PayrollDraft = {
    ...noExceptions,
    exceptions: [{ employeeId: "siti", date: dates[0], status: "absent" }],
    idaExtraHours: 2,
  };
  const baseline = calculatePayroll(draft, sales);
  const changed = calculatePayroll({ ...draft, sitiExtraHours: 2 }, sales);
  const before = baseline.employees.find(({ employeeId }) => employeeId === "siti")!;
  const after = changed.employees.find(({ employeeId }) => employeeId === "siti")!;
  assert.equal(after.extraDays, 0.5);
  assert.equal(after.wages, before.wages);
  assert.equal(after.bonus, before.bonus + 80_000);
  assert.equal(changed.total, baseline.total + 80_000);
  assert.deepEqual(
    changed.employees.find(({ employeeId }) => employeeId === "ida"),
    baseline.employees.find(({ employeeId }) => employeeId === "ida"),
  );
});

test("five paid days and seven paid days with a partial day earn no weekly adjustment", () => {
  const employees = calculatePayroll({
    ...noExceptions,
    exceptions: [
      { employeeId: "siti", date: dates[0], status: "absent" },
      { employeeId: "siti", date: dates[1], status: "absent" },
      { employeeId: "widya", date: dates[0], status: "partial" },
      { employeeId: "riyah", date: dates[0], status: "absent" },
      { employeeId: "riyah", date: dates[1], status: "absent" },
    ],
  }, sales).employees;
  assert(employees.filter(({ employeeId }) => ["siti", "widya", "riyah"].includes(employeeId))
    .every(({ extraDays, bonus, bonusDays }) => extraDays === 0 && bonus === bonusDays * 15_000));
});

test("Tambah Jam entries must be whole nonnegative numbers and old payroll data defaults to zero", () => {
  for (const value of [-1, 1.5, "2", null, Number.NaN, Number.MAX_SAFE_INTEGER, undefined]) {
    assert.equal(readDraft({ ...noExceptions, idaExtraHours: value }, FIRST_PAYROLL_WEEK), null);
    assert.equal(readDraft({ ...noExceptions, sitiExtraHours: value }, FIRST_PAYROLL_WEEK), null);
  }
  assert.equal(readDraft({ ...noExceptions, idaExtraHours: 2 }, FIRST_PAYROLL_WEEK)?.idaExtraHours, 2);
  const legacyDraft = { exceptions: [], zeroSalesDates: [] };
  assert.deepEqual(readDraft(legacyDraft, FIRST_PAYROLL_WEEK, true), noExceptions);
  assert.deepEqual(
    readDraft({ ...legacyDraft, idaExtraHours: 2 }, FIRST_PAYROLL_WEEK, true),
    { ...noExceptions, idaExtraHours: 2 },
  );
  const finalized = finalizedView({ status: "finalized", view: { ...legacyDraft, total: 2_660_000 } });
  assert.equal(finalized?.idaExtraHours, 0);
  assert.equal(finalized?.sitiExtraHours, 0);
  assert.equal(finalized?.total, 2_660_000);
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
  const allAbsent = calculatePayroll({ ...noExceptions, exceptions }, data);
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

test("payroll saves against the Firebase client API and rechecks a stale document version", async (context) => {
  const priorProject = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "demo-payroll";
  context.after(() => {
    if (priorProject === undefined) delete process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
    else process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = priorProject;
  });

  const { PayrollFirestore } = await import("../src/server/payrollFirestore");
  const { writePayroll } = await import("../src/server/weeklyPayroll");
  const db = new PayrollFirestore("Bearer test-owner", false);
  const weekName = db.name("PayrollWeeks", FIRST_PAYROLL_WEEK);
  const salesName = db.name("DailyTransaction", FIRST_PAYROLL_WEEK);
  const updateTime = "2026-12-07T01:00:00.000001Z";
  let commitAttempts = 0;
  context.mock.method(globalThis, "fetch", async (url: string, request: RequestInit) => {
    const method = url.split(":").pop();
    const payload = JSON.parse(String(request.body));
    assert.equal(payload.transaction, undefined);
    if (method === "beginTransaction") {
      return Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
    }
    if (method === "batchGet") {
      return Response.json(payload.documents.map((name: string) => name === salesName
        ? { found: { name, updateTime, fields: { total: { integerValue: "1100000" } } } }
        : { missing: name }));
    }
    if (method === "runQuery") return Response.json([]);
    assert.equal(method, "commit");
    assert.equal(payload.writes[0].update.name, weekName);
    assert.deepEqual(payload.writes[0].currentDocument, { exists: false });
    assert.deepEqual(payload.writes[0].update.fields.draft.mapValue.fields.idaExtraHours, { integerValue: "2" });
    assert.deepEqual(payload.writes[0].update.fields.draft.mapValue.fields.sitiExtraHours, { integerValue: "1" });
    assert(payload.writes.some((write: { verify?: string; currentDocument?: { updateTime?: string } }) =>
      write.verify === salesName && write.currentDocument?.updateTime === updateTime));
    if (++commitAttempts === 1) {
      return Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 });
    }
    return Response.json({});
  });

  const result = await writePayroll(db, FIRST_PAYROLL_WEEK, "test-owner", {
    action: "save", revision: 0, draft: { ...noExceptions, idaExtraHours: 2, sitiExtraHours: 1 },
  });
  assert.equal(result.view.idaExtraHours, 2);
  assert.equal(result.view.sitiExtraHours, 1);
  assert.equal(result.view.revision, 1);
  assert.equal(commitAttempts, 2);
});

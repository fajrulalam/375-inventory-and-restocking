import { createHash } from "node:crypto";
import { jakartaDateKey, jakartaMidnight, offsetDate } from "../utils/jakartaDates";
import {
  attendanceKey, calculatePayroll, isPayrollExtraHours, PAYROLL_CANTEEN, PAYROLL_CATEGORY, PAYROLL_EMPLOYEES,
  payrollExpenseId, workweekDates,
  type AttendanceException, type PayrollDraft, type PayrollSale, type PayrollView,
} from "../utils/payroll";
import { fieldFilter, PayrollFirestore, type PayrollTransaction } from "./payrollFirestore";

const emptyDraft: PayrollDraft = { exceptions: [], zeroSalesDates: [], idaExtraHours: 0, sitiExtraHours: 0 };
const validEmployees = new Set<string>(PAYROLL_EMPLOYEES.map(({ id }) => id));

export function readDraft(input: unknown, weekStart: string, allowLegacy = false): PayrollDraft | null {
  if (!input || typeof input !== "object") return null;
  const { exceptions, zeroSalesDates, idaExtraHours: rawIdaHours, sitiExtraHours: rawSitiHours } =
    input as Record<string, unknown>;
  const idaExtraHours = allowLegacy && rawIdaHours === undefined ? 0 : rawIdaHours;
  const sitiExtraHours = allowLegacy && rawSitiHours === undefined ? 0 : rawSitiHours;
  if (!isPayrollExtraHours(idaExtraHours) || !isPayrollExtraHours(sitiExtraHours)) return null;
  if (!Array.isArray(exceptions) || exceptions.length > 42
      || !Array.isArray(zeroSalesDates) || zeroSalesDates.length > 7) return null;
  const weekDates = new Set(workweekDates(weekStart));
  const keys = new Set<string>();
  const validated: AttendanceException[] = [];
  for (const exception of exceptions) {
    const { employeeId, date, status } = exception ?? {};
    if (!validEmployees.has(employeeId) || !weekDates.has(date)
        || (status !== "partial" && status !== "absent")) return null;
    const key = attendanceKey(employeeId, date);
    if (keys.has(key)) return null;
    keys.add(key);
    validated.push({ employeeId, date, status });
  }
  if (!zeroSalesDates.every((date) => weekDates.has(date))) return null;
  validated.sort((left, right) =>
    attendanceKey(left.employeeId, left.date).localeCompare(attendanceKey(right.employeeId, right.date)));
  return { exceptions: validated, zeroSalesDates: [...new Set<string>(zeroSalesDates)].sort(), idaExtraHours, sitiExtraHours };
}

function validAmount(amount: unknown): amount is number {
  return typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0;
}

async function readSales(db: PayrollFirestore, weekStart: string, transaction?: PayrollTransaction): Promise<PayrollSale[]> {
  const names = workweekDates(weekStart).map((date) => db.name("DailyTransaction", date));
  const documents = await db.get(names, transaction, ["total"]);
  return names.map((name) => {
    const date = name.slice(name.lastIndexOf("/") + 1);
    const document = documents.get(name);
    if (!document) return { date, status: "missing" };
    return validAmount(document.data.total)
      ? { date, status: "recorded", gross: document.data.total }
      : { date, status: "invalid" };
  });
}

async function findManualExpense(db: PayrollFirestore, weekStart: string, transaction?: PayrollTransaction) {
  const paymentDate = offsetDate(weekStart, 7);
  const expenses = await db.query("Expenses", {
    filters: [
      fieldFilter("timestamp", "GREATER_THAN_OR_EQUAL", { timestampValue: jakartaMidnight(paymentDate).toISOString() }),
      fieldFilter("timestamp", "LESS_THAN", { timestampValue: jakartaMidnight(offsetDate(paymentDate, 1)).toISOString() }),
    ],
    order: "timestamp",
    select: ["category", "sourceAccount", "canteenId"],
    transaction,
  });
  return expenses.some(({ id, data }) =>
    id !== payrollExpenseId(weekStart)
    && typeof data.category === "string" && /^gaji\s+mingguan(?:\s|$)/i.test(data.category.trim())
    && typeof data.sourceAccount === "string" && data.sourceAccount.toLowerCase() === "cash"
    && (!data.canteenId || data.canteenId === PAYROLL_CANTEEN),
  );
}

function buildDraftView(
  weekStart: string, revision: number, draft: PayrollDraft, sales: PayrollSale[], manualExpenseExists: boolean,
): PayrollView {
  const paymentDate = offsetDate(weekStart, 7);
  const result = calculatePayroll(draft, sales);
  const reviewToken = createHash("sha256")
    .update(JSON.stringify({ weekStart, revision, draft, sales, result, manualExpenseExists }))
    .digest("base64url");
  return {
    ...draft, ...result, weekStart, revision, paymentDate, sales, reviewToken, manualExpenseExists,
    status: "draft", expenseId: null, balanceSyncPending: false,
    canPost: jakartaDateKey() >= paymentDate && !manualExpenseExists
      && result.invalidSalesDates.length === 0 && result.requiresZeroConfirmation.length === 0,
  };
}

function finalizedView(data: Record<string, unknown> | undefined): PayrollView | null {
  if (data?.status !== "finalized") return null;
  const view = data.view as PayrollView;
  return {
    ...view,
    idaExtraHours: view.idaExtraHours ?? 0,
    sitiExtraHours: view.sitiExtraHours ?? 0,
    balanceSyncPending: data.balanceSyncPending === true,
  };
}

function storedDraft(data: Record<string, unknown> | undefined, weekStart: string) {
  if (!data) return { draft: emptyDraft, revision: 0 };
  const draft = readDraft(data.draft, weekStart, true);
  if (!draft || !validAmount(data.revision)) throw new Error("Invalid stored payroll draft");
  return { draft, revision: data.revision };
}

export async function loadPayroll(db: PayrollFirestore, weekStart: string): Promise<PayrollView> {
  const name = db.name("PayrollWeeks", weekStart);
  const data = (await db.get([name])).get(name)?.data;
  const paid = finalizedView(data);
  if (paid) return paid;
  const [sales, manual] = await Promise.all([readSales(db, weekStart), findManualExpense(db, weekStart)]);
  const { draft, revision } = storedDraft(data, weekStart);
  return buildDraftView(weekStart, revision, draft, sales, manual);
}

type Result = { view: PayrollView; code?: "review-changed" | "cannot-post" };

export async function writePayroll(
  db: PayrollFirestore, weekStart: string, ownerUid: string,
  request: { action: "save"; draft: PayrollDraft; revision: number } | { action: "post"; reviewToken: string },
): Promise<Result> {
  const name = db.name("PayrollWeeks", weekStart);
  return db.transact<Result>(async (transaction) => {
    const weeks = await db.get([name], transaction);
    const data = weeks.get(name)?.data;
    const paid = finalizedView(data);
    if (paid) return { result: { view: paid } };

    const { draft, revision } = storedDraft(data, weekStart);
    const [sales, manual] = await Promise.all([
      readSales(db, weekStart, transaction), findManualExpense(db, weekStart, transaction),
    ]);
    const current = buildDraftView(weekStart, revision, draft, sales, manual);
    if (request.action === "save") {
      if (request.revision !== revision) return { result: { view: current, code: "review-changed" } };
      const nextDraft = {
        ...request.draft,
        zeroSalesDates: request.draft.zeroSalesDates.filter((date) =>
          date < jakartaDateKey() && sales.some((sale) => sale.date === date && sale.status === "missing")),
      };
      const view = buildDraftView(weekStart, revision + 1, nextDraft, sales, manual);
      return {
        result: { view },
        writes: [db.write(name, { status: "draft", revision: view.revision, draft: nextDraft, updatedBy: ownerUid })],
      };
    }

    if (!current.canPost) return { result: { view: current, code: "cannot-post" } };
    if (request.reviewToken !== current.reviewToken) return { result: { view: current, code: "review-changed" } };
    const expenseId = current.total > 0 ? payrollExpenseId(weekStart) : null;
    const paymentTimestamp = jakartaMidnight(current.paymentDate);
    const view: PayrollView = {
      ...current, canPost: false, status: "finalized", expenseId, balanceSyncPending: expenseId !== null,
    };
    const writes = [db.write(name, {
      status: "finalized", paymentTimestamp, balanceSyncPending: view.balanceSyncPending,
      total: view.total, expenseId, postedBy: ownerUid, postedAt: new Date(), view,
    })];
    if (expenseId) {
      writes.push(db.create(db.name("Expenses", expenseId), {
        amount: view.total,
        category: PAYROLL_CATEGORY,
        sourceAccount: "cash",
        canteenId: PAYROLL_CANTEEN,
        timestamp: paymentTimestamp,
        addedFromDashboardWeb: true,
        payrollWeekStart: weekStart,
      }));
    }
    return { result: { view }, writes };
  });
}

export { finalizedView };

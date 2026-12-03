import { isDateKey, offsetDate } from "./jakartaDates";

export const FIRST_PAYROLL_WEEK = "2026-11-30";
export const PAYROLL_CATEGORY = "Gaji Mingguan";
export const PAYROLL_CANTEEN = "canteen375_plazaUnipdu";
export const PAYROLL_BONUS_THRESHOLD = 1_000_000;
export const PAYROLL_DAILY_BONUS = 15_000;

export const PAYROLL_EMPLOYEES = [
  { id: "amel", name: "Amel", dailyWage: 50_000 },
  { id: "widya", name: "Widya", dailyWage: 50_000 },
  { id: "riyah", name: "Riyah", dailyWage: 50_000 },
  { id: "siti", name: "Siti", dailyWage: 60_000 },
  { id: "mak-ul", name: "Mak Ul", dailyWage: 70_000 },
  { id: "ida", name: "Ida", dailyWage: 50_000 },
] as const;

type EmployeeId = typeof PAYROLL_EMPLOYEES[number]["id"];
export type Attendance = "full" | "partial" | "absent";

export interface AttendanceException {
  employeeId: EmployeeId;
  date: string;
  status: Exclude<Attendance, "full">;
}

export type PayrollSale =
  | { date: string; status: "recorded"; gross: number }
  | { date: string; status: "missing" | "invalid" };

export interface PayrollDraft {
  exceptions: AttendanceException[];
  zeroSalesDates: string[];
}

export interface EmployeePay {
  employeeId: EmployeeId;
  name: string;
  dailyWage: number;
  fullDays: number;
  paidDays: number;
  extraDays: number;
  bonusDays: number;
  wages: number;
  bonus: number;
  total: number;
}

export interface PayrollCalculation {
  employees: EmployeePay[];
  requiresZeroConfirmation: string[];
  invalidSalesDates: string[];
  total: number;
}

export interface PayrollView extends PayrollDraft, PayrollCalculation {
  weekStart: string;
  paymentDate: string;
  sales: PayrollSale[];
  revision: number;
  reviewToken: string;
  status: "draft" | "finalized";
  expenseId: string | null;
  balanceSyncPending: boolean;
  manualExpenseExists: boolean;
  canPost: boolean;
}

export function payrollExpenseId(weekStart: string) {
  return `payroll-${weekStart}`;
}

export function weekStartFor(date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return offsetDate(date, -((weekday + 6) % 7));
}

export function isPayrollMonday(value: unknown): value is string {
  return isDateKey(value) && weekStartFor(value) === value;
}

export function workweekDates(weekStart: string) {
  return Array.from({ length: 7 }, (_, day) => offsetDate(weekStart, day));
}

export function attendanceKey(employeeId: EmployeeId, date: string) {
  return `${employeeId}:${date}`;
}

export function calculatePayroll(draft: PayrollDraft, sales: PayrollSale[]): PayrollCalculation {
  const attendance = new Map(
    draft.exceptions.map(({ employeeId, date, status }) => [attendanceKey(employeeId, date), status]),
  );
  const confirmedZero = new Set(draft.zeroSalesDates);
  const requiresZeroConfirmation = sales.filter((sale) =>
    sale.status === "missing"
    && !confirmedZero.has(sale.date)
    && PAYROLL_EMPLOYEES.some(({ id }) => !attendance.has(attendanceKey(id, sale.date))),
  ).map(({ date }) => date);

  const employees = PAYROLL_EMPLOYEES.map(({ id, name, dailyWage }) => {
    let fullDays = 0;
    let paidDays = 0;
    let bonusDays = 0;
    for (const sale of sales) {
      const status = attendance.get(attendanceKey(id, sale.date)) ?? "full";
      if (status !== "absent") paidDays++;
      if (status === "full") {
        fullDays++;
        if (sale.status === "recorded" && sale.gross >= PAYROLL_BONUS_THRESHOLD) bonusDays++;
      }
    }
    const extraDays = fullDays === 7 ? 1 : 0;
    const wages = (paidDays + extraDays) * dailyWage;
    const bonus = bonusDays * PAYROLL_DAILY_BONUS;
    return { employeeId: id, name, dailyWage, fullDays, paidDays, extraDays, bonusDays, wages, bonus, total: wages + bonus };
  });

  return {
    employees,
    requiresZeroConfirmation,
    invalidSalesDates: sales.filter(({ status }) => status === "invalid").map(({ date }) => date),
    total: employees.reduce((sum, employee) => sum + employee.total, 0),
  };
}

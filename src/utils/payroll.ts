import { isDateKey, offsetDate } from "./jakartaDates";

export const FIRST_PAYROLL_WEEK = "2026-11-30";
export const PAYROLL_CATEGORY = "Gaji Mingguan";
export const PAYROLL_CANTEEN = "canteen375_plazaUnipdu";
export const PAYROLL_BONUS_THRESHOLD = 1_000_000;
export const PAYROLL_DAILY_BONUS = 15_000;
const SITI_EXTRA_HOUR_RATE = 40_000;
const IDA_EXTRA_HOUR_RATE = 15_000;
export const PAYROLL_EXTRA_HOURS = [
  { field: "sitiExtraHours", name: "Siti", rate: SITI_EXTRA_HOUR_RATE },
  { field: "idaExtraHours", name: "Ida", rate: IDA_EXTRA_HOUR_RATE },
] as const;
export type ExtraHoursField = typeof PAYROLL_EXTRA_HOURS[number]["field"];

export const PAYROLL_EMPLOYEES = [
  { id: "amel", name: "Amel", dailyWage: 50_000, sixDayBonus: 15_000 },
  { id: "widya", name: "Widya", dailyWage: 50_000, sixDayBonus: 15_000 },
  { id: "riyah", name: "Riyah", dailyWage: 50_000, sixDayBonus: 15_000 },
  { id: "siti", name: "Siti", dailyWage: 60_000, sixDayExtraDays: 0.5 },
  { id: "mak-ul", name: "Mak Ul", dailyWage: 70_000, sixDayExtraDays: 0.5 },
  { id: "ida", name: "Ida", dailyWage: 50_000 },
] as const;

const maxAttendancePay = PAYROLL_EMPLOYEES.reduce(
  (sum, employee) => sum + 8 * employee.dailyWage + 7 * PAYROLL_DAILY_BONUS, 0,
);
const combinedExtraHourRate = PAYROLL_EXTRA_HOURS.reduce((sum, entry) => sum + entry.rate, 0);
export const MAX_EXTRA_HOURS = Math.floor((Number.MAX_SAFE_INTEGER - maxAttendancePay) / combinedExtraHourRate);

export function isPayrollExtraHours(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_EXTRA_HOURS;
}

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
  idaExtraHours: number;
  sitiExtraHours: number;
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

  const sitiExtraBonus = draft.sitiExtraHours * SITI_EXTRA_HOUR_RATE;
  const idaExtraWages = draft.idaExtraHours * IDA_EXTRA_HOUR_RATE;
  const employees = PAYROLL_EMPLOYEES.map((employee) => {
    const { id, name, dailyWage } = employee;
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
    const sixDayExtra = paidDays === 6 && "sixDayExtraDays" in employee ? employee.sixDayExtraDays : 0;
    const sixDayBonus = paidDays === 6 && "sixDayBonus" in employee ? employee.sixDayBonus : 0;
    const extraDays = fullDays === 7 ? 1 : sixDayExtra;
    const wages = (paidDays + extraDays) * dailyWage + (id === "ida" ? idaExtraWages : 0);
    const bonus = bonusDays * PAYROLL_DAILY_BONUS + sixDayBonus + (id === "siti" ? sitiExtraBonus : 0);
    return { employeeId: id, name, dailyWage, fullDays, paidDays, extraDays, bonusDays, wages, bonus, total: wages + bonus };
  });

  return {
    employees,
    requiresZeroConfirmation,
    invalidSalesDates: sales.filter(({ status }) => status === "invalid").map(({ date }) => date),
    total: employees.reduce((sum, employee) => sum + employee.total, 0),
  };
}

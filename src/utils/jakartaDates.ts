const jakartaCalendar = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Jakarta",
});

export function jakartaDateKey(date = new Date()): string {
  const parts = jakartaCalendar.formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

export function jakartaMidnight(date: string): Date {
  return new Date(`${date}T00:00:00+07:00`);
}

export function offsetDate(date: string, days: number): string {
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function offsetMonth(month: string, months: number): string {
  const utc = new Date(`${month}-01T00:00:00Z`);
  utc.setUTCMonth(utc.getUTCMonth() + months);
  return utc.toISOString().slice(0, 7);
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

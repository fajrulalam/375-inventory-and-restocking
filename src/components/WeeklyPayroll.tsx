"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { jakartaDateKey, offsetDate } from "@/utils/jakartaDates";
import {
  attendanceKey, calculatePayroll, FIRST_PAYROLL_WEEK, isPayrollExtraHours, MAX_EXTRA_HOURS, PAYROLL_EXTRA_HOURS, weekStartFor,
  type ExtraHoursField,
  type Attendance, type AttendanceException, type PayrollDraft, type PayrollView,
} from "@/utils/payroll";
import { requestPayroll, type PayrollReply } from "@/utils/payrollClient";

const idr = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", maximumFractionDigits: 0,
});
const number = new Intl.NumberFormat("id-ID");
const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const dayLabel = new Intl.DateTimeFormat("id-ID", { weekday: "short", timeZone: "UTC" });
const attendanceLabels: Record<Attendance, string> = {
  full: "Hadir penuh",
  partial: "Hadir sebagian",
  absent: "Tidak hadir",
};
const button = "rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40";
const primary = "rounded-xl bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-40";

function formatDate(date: string) {
  return shortDate.format(new Date(`${date}T00:00:00Z`));
}

function formatDay(date: string) {
  return dayLabel.format(new Date(`${date}T00:00:00Z`));
}

function toDraft(view: PayrollView): PayrollDraft {
  return {
    exceptions: view.exceptions,
    zeroSalesDates: view.zeroSalesDates,
    idaExtraHours: view.idaExtraHours,
    sitiExtraHours: view.sitiExtraHours,
  };
}

function getDefaultWeek(testing: boolean) {
  const today = jakartaDateKey();
  const monday = weekStartFor(today);
  const lastWeek = offsetDate(monday, -7);
  return today === monday && (testing || lastWeek >= FIRST_PAYROLL_WEEK) ? lastWeek : monday;
}

export default function WeeklyPayroll({ user, testing, initialWeek, onClose, onShowExpense }: {
  user: User;
  testing: boolean;
  initialWeek?: string;
  onClose: () => void;
  onShowExpense: (paymentDate: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const [week, setWeek] = useState(() => initialWeek ?? getDefaultWeek(testing));
  const [view, setView] = useState<PayrollView | null>(null);
  const [draft, setDraft] = useState<PayrollDraft>({ exceptions: [], zeroSalesDates: [], idaExtraHours: 0, sitiExtraHours: 0 });
  const [pending, setPending] = useState<"save" | "post" | "sync" | null>(null);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [review, setReview] = useState(false);
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const latestWeek = weekStartFor(jakartaDateKey());
  const finalized = view?.status === "finalized";
  const dirty = view !== null && JSON.stringify(draft) !== JSON.stringify(toDraft(view));
  const working = pending !== null;
  const visibleView = view?.weekStart === week ? view : null;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    requestPayroll(user, testing, { action: "load", weekStart: week }, controller.signal)
      .then((reply) => {
        if (controller.signal.aborted) return;
        if (reply.view) {
          setView(reply.view);
          setDraft(toDraft(reply.view));
          setUncertain(false);
        } else {
          setMessage(reply.error === "owner-required" ? "Akses khusus pemilik." : "Gaji mingguan gagal dimuat.");
        }
        setLoaded(true);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setMessage("Gaji mingguan gagal dimuat.");
        setLoaded(true);
      });
    return () => controller.abort();
  }, [user, testing, week, reload]);

  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  function close() {
    if (working) return;
    if (dirty && !window.confirm("Buang perubahan gaji yang belum disimpan?")) return;
    onClose();
  }

  function showWeek(nextWeek: string) {
    setLoaded(false);
    setView(null);
    setReview(false);
    setMessage("");
    setNotice("");
    setUncertain(false);
    setWeek(nextWeek);
  }

  function changeAttendance(employeeId: AttendanceException["employeeId"], date: string, status: Attendance) {
    setReview(false);
    setMessage("");
    setNotice("");
    setDraft((previous) => {
      const exceptions = previous.exceptions.filter((entry) => entry.employeeId !== employeeId || entry.date !== date);
      if (status !== "full") exceptions.push({ employeeId, date, status });
      exceptions.sort((first, second) =>
        attendanceKey(first.employeeId, first.date).localeCompare(attendanceKey(second.employeeId, second.date)));
      return { ...previous, exceptions };
    });
  }

  function changeExtraHours(field: ExtraHoursField, hours: number) {
    if (!isPayrollExtraHours(hours)) return;
    setReview(false);
    setMessage("");
    setNotice("");
    setDraft((previous) => ({ ...previous, [field]: hours }));
  }

  function confirmZero(date: string) {
    setReview(false);
    setNotice("");
    setDraft((previous) => ({
      ...previous,
      zeroSalesDates: previous.zeroSalesDates.includes(date)
        ? previous.zeroSalesDates.filter((entry) => entry !== date)
        : [...previous.zeroSalesDates, date].sort(),
    }));
  }

  function applyReply(reply: PayrollReply) {
    if (!reply.view) return false;
    setView(reply.view);
    setDraft(toDraft(reply.view));
    if (reply.code) {
      setNotice("");
      setMessage(reply.code === "review-changed"
        ? "Data minggu ini berubah. Tinjau kembali kehadiran dan total gaji."
        : "Pembayaran belum dapat dicatat. Periksa tanggal, penjualan, dan pengeluaran yang sudah ada.");
    }
    return !reply.code;
  }

  async function sync(payment: PayrollView) {
    if (!payment.balanceSyncPending) return;
    setPending("sync");
    try {
      const reply = await requestPayroll(user, testing, { action: "sync", weekStart: week });
      if (!applyReply(reply)) setMessage("Saldo kas belum tersinkron. Coba sinkronkan lagi.");
      else if (reply.view?.balanceSyncPending) setNotice("Pengeluaran sudah tercatat. Sinkronisasi menunggu laporan kas.");
      else setNotice("Saldo kas sudah tersinkron.");
    } catch {
      setMessage("Saldo kas belum tersinkron. Coba sinkronkan lagi.");
    } finally {
      setPending(null);
    }
  }

  async function save() {
    if (!visibleView || working) return;
    setPending("save");
    setMessage("");
    setNotice("");
    try {
      const reply = await requestPayroll(user, testing, { action: "save", weekStart: week, revision: visibleView.revision, draft });
      if (applyReply(reply)) setNotice("Perubahan gaji tersimpan.");
      else if (!reply.view) setMessage("Perubahan gaji gagal disimpan.");
    } catch {
      setMessage("Perubahan gaji gagal disimpan.");
    } finally {
      setPending(null);
    }
  }

  async function post() {
    if (!visibleView || working || dirty || !review) return;
    setPending("post");
    setMessage("");
    setNotice("");
    setReview(false);
    try {
      let reply = await requestPayroll(user, testing, { action: "post", weekStart: week, reviewToken: visibleView.reviewToken })
        .catch(() => null);
      if (!reply?.view) {
        reply = await requestPayroll(user, testing, { action: "load", weekStart: week }).catch(() => null);
        if (reply?.view?.status !== "finalized") {
          setUncertain(true);
          setMessage("Status pembayaran belum terverifikasi. Muat ulang sebelum mencatat pembayaran lagi.");
          return;
        }
      }
      if (applyReply(reply) && reply.view?.status === "finalized") {
        if (reply.view.expenseId) {
          onShowExpense(reply.view.paymentDate);
          await sync(reply.view);
        } else {
          setNotice("Minggu diselesaikan dengan total Rp0.");
        }
      }
    } finally {
      setPending(null);
    }
  }

  const calculation = visibleView
    ? finalized ? visibleView : calculatePayroll(draft, visibleView.sales)
    : null;
  const attendance = new Map(draft.exceptions.map((entry) => [attendanceKey(entry.employeeId, entry.date), entry.status]));
  const minWeek = testing ? undefined : FIRST_PAYROLL_WEEK;

  return (
    <dialog ref={dialog} aria-labelledby="weekly-payroll-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="m-auto max-h-[92dvh] w-[calc(100%-1rem)] max-w-5xl rounded-2xl bg-white text-gray-900 shadow-2xl backdrop:bg-gray-900/50 sm:w-[calc(100%-3rem)]">
      <div className="sticky top-0 z-10 border-b border-gray-100 bg-white px-4 py-4 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="weekly-payroll-title" className="text-lg font-bold">Gaji Mingguan</h2>
            {visibleView && (
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-500">
                {formatDate(week)} – {formatDate(offsetDate(week, 6))}
                {finalized ? (
                  <span className="rounded-lg bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800">
                    {visibleView.expenseId ? `Dibayar · ${formatDate(visibleView.paymentDate)}` : "Selesai · Rp0"}
                  </span>
                ) : <span>· Senin, {formatDate(visibleView.paymentDate)}</span>}
              </p>
            )}
          </div>
          <button className={button} type="button" disabled={working} onClick={close}>Tutup</button>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-2">
          <button className={button} type="button" disabled={working || dirty || (!!minWeek && week <= minWeek)}
            onClick={() => showWeek(offsetDate(week, -7))} aria-label="Minggu sebelumnya">‹</button>
          <label className="flex flex-col gap-0.5 text-xs font-medium text-gray-600">
            Minggu kerja
            <input type="date" className={button} min={minWeek} max={latestWeek} value={week}
              disabled={working || dirty}
              onChange={(event) => {
                if (!event.target.value) return;
                const nextWeek = weekStartFor(event.target.value);
                if (nextWeek !== week && nextWeek <= latestWeek && (!minWeek || nextWeek >= minWeek)) showWeek(nextWeek);
              }} />
          </label>
          <button className={button} type="button" disabled={working || dirty || week >= latestWeek}
            onClick={() => showWeek(offsetDate(week, 7))} aria-label="Minggu berikutnya">›</button>
          <button type="button" className={button} disabled={working || dirty}
            onClick={() => { setLoaded(false); setMessage(""); setNotice(""); setReview(false); setReload((value) => value + 1); }}>
            Muat ulang
          </button>
        </div>
      </div>

      <div className="space-y-5 px-4 py-4 sm:px-6">
        {!loaded && <p role="status" className="text-sm text-gray-500">Memuat gaji mingguan…</p>}
        {message && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>}
        {notice && <p role="status" className="rounded-xl bg-gray-100 px-3 py-2 text-sm text-gray-700">{notice}</p>}
        {loaded && visibleView && calculation && (
          <>
            {visibleView.manualExpenseExists && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Pengeluaran Gaji Mingguan sudah tercatat pada {formatDate(visibleView.paymentDate)}.
              </p>
            )}
            {calculation.invalidSalesDates.length > 0 && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Data penjualan perlu diperiksa untuk {calculation.invalidSalesDates.map(formatDate).join(", ")}.
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[56rem] text-sm">
                <thead className="bg-gray-50 text-gray-700">
                  <tr>
                    <th scope="col" className="sticky left-0 bg-gray-50 p-3 text-left">Nama</th>
                    {visibleView.sales.map((sale) => (
                      <th key={sale.date} scope="col" className="p-3 text-left align-top">
                        <span className="block whitespace-nowrap">{formatDay(sale.date)}, {formatDate(sale.date)}</span>
                        <span className="mt-1 block whitespace-nowrap text-xs font-medium text-gray-500">
                          {sale.status === "recorded" ? idr.format(sale.gross)
                            : sale.status === "invalid" ? "Data tidak valid"
                            : draft.zeroSalesDates.includes(sale.date) ? "Rp0 · dikonfirmasi" : "Belum ada data"}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {visibleView.employees.map((employee) => (
                    <tr key={employee.employeeId}>
                      <th scope="row" className="sticky left-0 whitespace-nowrap bg-white p-3 text-left">{employee.name}</th>
                      {visibleView.sales.map(({ date }) => {
                        const status = attendance.get(attendanceKey(employee.employeeId, date)) ?? "full";
                        return (
                          <td key={date} className="px-2 py-2">
                            {finalized ? <span className="whitespace-nowrap">{attendanceLabels[status]}</span> : (
                              <select aria-label={`${employee.name}, ${formatDay(date)} ${formatDate(date)}`}
                                className={`w-full rounded-lg border px-2 py-2 text-xs font-medium ${status === "full"
                                  ? "border-gray-200 bg-white" : status === "partial"
                                    ? "border-amber-200 bg-amber-50 text-amber-900" : "border-red-200 bg-red-50 text-red-900"}`}
                                value={status} disabled={working}
                                onChange={(event) => changeAttendance(employee.employeeId, date, event.target.value as Attendance)}>
                                {Object.entries(attendanceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                              </select>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!finalized && visibleView.sales.some((sale) => sale.status === "missing" && sale.date < jakartaDateKey()
              && (calculation.requiresZeroConfirmation.includes(sale.date) || draft.zeroSalesDates.includes(sale.date))) && (
              <fieldset className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm">
                <legend className="px-1 font-semibold text-amber-950">Konfirmasi penjualan Rp0</legend>
                {visibleView.sales.filter((sale) => sale.status === "missing" && sale.date < jakartaDateKey()
                  && (calculation.requiresZeroConfirmation.includes(sale.date) || draft.zeroSalesDates.includes(sale.date))).map(({ date }) => (
                  <label className="flex items-center gap-2 text-amber-950" key={date}>
                    <input type="checkbox" checked={draft.zeroSalesDates.includes(date)} disabled={working}
                      onChange={() => confirmZero(date)} />
                    {formatDay(date)}, {formatDate(date)}
                  </label>
                ))}
              </fieldset>
            )}
            {PAYROLL_EXTRA_HOURS.map(({ field, name, rate }) => {
              const hours = draft[field];
              if (finalized && hours === 0) return null;
              return (
                <div key={field} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 px-3 py-2.5 text-sm">
                  <div>
                    {finalized ? <p className="font-semibold">Tambah Jam {name}</p> : (
                      <label htmlFor={field} className="font-semibold">Tambah Jam {name}</label>
                    )}
                    <p id={`${field}-rate`} className="text-xs text-gray-600">{idr.format(rate)} per jam</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {finalized ? (
                      <span className="tabular-nums">{number.format(hours)} jam</span>
                    ) : (
                      <input id={field} type="number" inputMode="numeric" min={0} max={MAX_EXTRA_HOURS}
                        step={1} placeholder="0" value={hours || ""} disabled={working}
                        aria-describedby={`${field}-rate`} className="w-20 rounded-lg border border-gray-300 px-2 py-1.5 text-right tabular-nums"
                        onChange={({ currentTarget }) => {
                          if (!currentTarget.validity.badInput) {
                            changeExtraHours(field, currentTarget.value === "" ? 0 : currentTarget.valueAsNumber);
                          }
                        }} />
                    )}
                    <output htmlFor={finalized ? undefined : field} aria-label={`Nilai Tambah Jam ${name}`}
                      className="font-semibold tabular-nums">{idr.format(hours * rate)}</output>
                  </div>
                </div>
              );
            })}
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[19rem] text-xs sm:text-sm">
                <thead className="bg-gray-50 text-gray-700">
                  <tr>
                    <th scope="col" className="p-2 text-left sm:p-3">Nama</th>
                    <th scope="col" className="hidden p-3 text-left sm:table-cell">Hari dibayar</th>
                    {["Gaji", "Bonus", "Total"].map((name) => (
                      <th key={name} scope="col" className="p-2 text-right sm:p-3">{name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {calculation.employees.map((employee) => {
                    const days = employee.extraDays === 1
                      ? `${employee.paidDays} + 1`
                      : number.format(employee.paidDays + employee.extraDays);
                    return (
                      <tr key={employee.employeeId}>
                        <th scope="row" className="whitespace-nowrap p-2 text-left sm:p-3">
                          {employee.name}
                          <span className="mt-0.5 block text-xs font-normal text-gray-500 sm:hidden">{days} hari</span>
                        </th>
                        <td className="hidden p-3 sm:table-cell">{days}</td>
                        <td className="whitespace-nowrap p-2 text-right tabular-nums sm:p-3">{idr.format(employee.wages)}</td>
                        <td className="whitespace-nowrap p-2 text-right tabular-nums sm:p-3">{idr.format(employee.bonus)}</td>
                        <td className="whitespace-nowrap p-2 text-right font-semibold tabular-nums sm:p-3">{idr.format(employee.total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-gray-50 font-bold">
                  <tr>
                    <th colSpan={3} scope="row" className="p-2 text-left sm:hidden">Total tunai</th>
                    <th colSpan={4} scope="row" className="hidden p-3 text-left sm:table-cell">Total tunai</th>
                    <td className="whitespace-nowrap p-2 text-right tabular-nums sm:p-3">{idr.format(calculation.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {finalized && visibleView.expenseId && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={button} disabled={working}
                  onClick={() => { onShowExpense(visibleView.paymentDate); onClose(); }}>Lihat di Cashflow</button>
                {visibleView.balanceSyncPending && <button type="button" className={button} disabled={working}
                  onClick={() => void sync(visibleView)}>{pending === "sync" ? "Menyinkronkan…" : "Sinkronkan saldo kas"}</button>}
              </div>
            )}
            {!finalized && (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {dirty && <button type="button" className={button} disabled={working}
                  onClick={() => { setDraft(toDraft(visibleView)); setReview(false); }}>Buang perubahan</button>}
                <button type="button" className={button} disabled={!dirty || working}
                  onClick={() => void save()}>{pending === "save" ? "Menyimpan…" : "Simpan perubahan"}</button>
                {!review && <button type="button" className={primary}
                  disabled={!visibleView.canPost || dirty || working || uncertain}
                  onClick={() => setReview(true)}>{pending === "post" ? "Mencatat…" : "Tinjau pembayaran"}</button>}
              </div>
            )}
            {review && !dirty && !finalized && (
              <section className="rounded-xl border border-gray-200 bg-gray-50 p-4">
                <h3 ref={reviewHeading} tabIndex={-1} className="font-bold">Konfirmasi pembayaran tunai</h3>
                <p className="mt-1 text-sm text-gray-600">
                  {visibleView.total > 0
                    ? `Catat ${idr.format(visibleView.total)} pada Senin, ${formatDate(visibleView.paymentDate)}, setelah uang diserahkan.`
                    : "Selesaikan minggu ini dengan total Rp0."}
                </p>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <button type="button" className={button} disabled={working} onClick={() => setReview(false)}>Kembali</button>
                  <button type="button" className={primary} disabled={working}
                    onClick={() => void post()}>{visibleView.total > 0 ? "Catat sudah dibayar" : "Selesaikan minggu"}</button>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}

"use client";

import { Fragment, useEffect, useState } from "react";
import Image from "next/image";
import { getApp, getApps, initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";
import MemberProfileAnalytics, { MemberProfileDetails } from "@/components/MemberProfileAnalytics";
import Sidebar from "@/components/Sidebar";
import { firebaseConfig } from "@/config/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useTestingMode } from "@/contexts/TestingModeContext";
import {
  fetchCustomerAnalytics,
  getCustomerAnalyticsRange,
  type OrderGroup,
  type summarizeCustomerOrders,
} from "@/utils/customerAnalytics";
import { formatCurrency } from "@/utils/formatters";
import { getTodayFormattedDate } from "@/utils/historicalDataUtils";
import {
  fetchMemberProfiles, matchesProfile, profileCategories,
  type MemberProfile, type ProfileFilter,
} from "@/utils/memberProfiles";

type Analytics = ReturnType<typeof summarizeCustomerOrders>;
type MemberSort = "value" | "orders" | "recent";

const db = getFirestore(getApps().length ? getApp() : initializeApp(firebaseConfig));
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const axisLabel = new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "UTC" });
const integer = new Intl.NumberFormat("en-GB");
const percentage = new Intl.NumberFormat("en-GB", {
  style: "percent",
  maximumFractionDigits: 1,
});
const panel = "min-w-0 rounded-2xl border border-gray-200/80 bg-white shadow-sm";
const control =
  "min-h-10 rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-700 shadow-xs hover:border-gray-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600";
const groups: { key: OrderGroup; label: string; color: string }[] = [
  { key: "member", label: "Member orders", color: "bg-indigo-600" },
  { key: "guest", label: "Guest orders", color: "bg-slate-300" },
  { key: "unclassified", label: "Unclassified orders", color: "bg-amber-300" },
];
const pageSize = 12;

function formatDay(day: string) {
  return dateLabel.format(new Date(day));
}

function formatDateRange(firstDay: string, lastDay: string) {
  const firstYear = firstDay.slice(0, 4);
  const lastYear = lastDay.slice(0, 4);
  const start = firstYear === lastYear ? formatDay(firstDay) : formatDay(firstDay) + ", " + firstYear;
  return start + " – " + formatDay(lastDay) + ", " + lastYear;
}

function orderCount(day: Analytics["daily"][number]) {
  return day.member + day.guest + day.unclassified;
}

function OrderActivity({ data }: { data: Analytics }) {
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const activeGroups = groups.filter(
    ({ key }) => key !== "unclassified" || data.totals.unclassified.orders > 0,
  );
  const selectedDay = data.daily.find((day) => day.date === selectedDate)
    ?? data.daily.findLast((day) => orderCount(day) > 0)
    ?? data.daily[0];
  const maximum = Math.max(...data.daily.map(orderCount));
  const scale = Math.max(4, Math.ceil(maximum / 20) * 20);

  return (
    <section aria-labelledby="order-activity" className={panel + " p-5 sm:p-6"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="order-activity" className="text-base font-semibold text-gray-950">Orders by day</h2>
          <p className="mt-1 text-sm text-gray-500">Select a day to see the breakdown.</p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
          {activeGroups.map(({ key, label, color }) => (
            <li key={key} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={color + " size-2.5 rounded-sm"} />
              {label}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6 flex min-w-0 gap-2">
        <div aria-hidden="true" className="flex h-44 flex-col justify-between pb-0.5 text-right text-[11px] tabular-nums text-gray-500">
          <span>{scale}</span><span>{scale / 2}</span><span>0</span>
        </div>
        <div className="relative min-w-0 grow">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 flex h-44 flex-col justify-between">
            {[0, 1, 2].map((line) => <div key={line} className="border-t border-gray-100" />)}
          </div>
          <div
            className="relative grid"
            style={{ gridTemplateColumns: "repeat(" + data.daily.length + ", minmax(0, 1fr))" }}
          >
            {data.daily.map((day, index) => {
              const selected = day.date === selectedDay.date;
              const breakdown = activeGroups.map(({ key, label }) => label + " " + day[key]).join(", ");
              const label = formatDay(day.date) + ", " + orderCount(day) + " orders. " + breakdown + ".";
              const showLabel = data.daily.length === 7 || index === 0 || index === data.daily.length - 1
                || index % (data.daily.length === 14 ? 3 : 5) === 0;
              return (
                <button
                  key={day.date}
                  type="button"
                  aria-pressed={selected}
                  aria-label={label}
                  title={label}
                  onClick={() => setSelectedDate(day.date)}
                  className="group flex min-w-0 flex-col items-center rounded-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-600"
                >
                  <span className={"flex h-44 w-full items-end justify-center px-px transition-colors group-hover:bg-indigo-50/70 " + (selected ? "bg-indigo-50/70" : "")}>
                    <span className="flex h-full w-3/4 max-w-9 flex-col-reverse justify-start">
                      {activeGroups.map(({ key, color }) => (
                        <span
                          key={key}
                          aria-hidden="true"
                          className={color}
                          style={{ height: day[key] / scale * 100 + "%" }}
                        />
                      ))}
                    </span>
                  </span>
                  <span aria-hidden="true" className={"mt-2 h-4 text-[10px] tabular-nums sm:text-xs " + (selected ? "font-semibold text-indigo-700" : "text-gray-500")}>
                    {showLabel ? axisLabel.format(new Date(day.date)) : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div aria-live="polite" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-gray-100 pt-4 text-xs tabular-nums text-gray-600">
        <span className="font-semibold text-gray-900">{formatDay(selectedDay.date)}</span>
        {activeGroups.map(({ key, label }) => (
          <span key={key}><b className="font-semibold text-gray-900">{integer.format(selectedDay[key])}</b> {label.toLowerCase()}</span>
        ))}
      </div>
    </section>
  );
}

function PopularItems({ items }: { items: Analytics["memberItems"] }) {
  const highestQuantity = items[0]?.quantity ?? 1;
  return (
    <section aria-labelledby="popular-items" className={panel + " p-5 sm:p-6"}>
      <h2 id="popular-items" className="text-base font-semibold text-gray-950">Popular with members</h2>
      <p className="mt-1 text-sm text-gray-500">Top menu items by units ordered</p>
      {items.length === 0 ? (
        <p className="mt-6 text-sm text-gray-600">No member item records in this period.</p>
      ) : (
        <ol className="mt-5 space-y-4">
          {items.slice(0, 5).map(({ name, quantity }) => (
            <li key={name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 wrap-break-word font-medium text-gray-800">{name}</span>
                <span className="shrink-0 tabular-nums text-gray-600">{integer.format(quantity)}</span>
              </div>
              <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-indigo-50">
                <div className="h-full rounded-full bg-indigo-500" style={{ width: quantity / highestQuantity * 100 + "%" }} />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function MemberTable({ members, profiles, filter, onClearFilter }: {
  members: Analytics["members"];
  profiles?: Map<string, MemberProfile>;
  filter: ProfileFilter | null;
  onClearFilter: () => void;
}) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<MemberSort>("value");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = search.trim().toLocaleLowerCase();
  const matches = members.filter((member) =>
    (!filter || matchesProfile(profiles?.get(member.id), filter)) &&
    member.name.toLocaleLowerCase().includes(query),
  );
  const compare = {
    value: (a: typeof members[number], b: typeof members[number]) => b.value - a.value,
    orders: (a: typeof members[number], b: typeof members[number]) => b.orders.length - a.orders.length,
    recent: (a: typeof members[number], b: typeof members[number]) => b.lastServedAt - a.lastServedAt,
  };
  matches.sort((a, b) => compare[sort](a, b) || a.name.localeCompare(b.name));
  const first = page * pageSize;
  const visible = matches.slice(first, first + pageSize);

  return (
    <section aria-labelledby="member-table" className={panel}>
      <div id="member-activity" className="flex flex-wrap items-end justify-between gap-4 p-5 sm:p-6">
        <div>
          <h2 id="member-table" className="text-base font-semibold text-gray-950">Member activity</h2>
          <p className="mt-1 text-sm text-gray-500">Open a member to see their orders in this period.</p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <input
            type="search"
            aria-label="Search by member name"
            placeholder="Find member"
            className={control + " min-w-0 flex-1 sm:w-48"}
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(0); setExpanded(null); }}
          />
          <select
            aria-label="Sort members"
            className={control}
            value={sort}
            onChange={(event) => { setSort(event.target.value as MemberSort); setPage(0); setExpanded(null); }}
          >
            <option value="value">Highest order value</option>
            <option value="orders">Most orders</option>
            <option value="recent">Most recent</option>
          </select>
        </div>
      </div>
      {filter && (
        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 px-5 py-2 text-sm sm:px-6">
          <span className="font-medium text-indigo-900">{filter.label}</span>
          <button type="button" onClick={onClearFilter} className="rounded px-2 py-1 text-xs font-medium text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600">
            Clear profile filter
          </button>
        </div>
      )}
      {visible.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="border-y border-gray-100 bg-gray-50 text-xs text-gray-600">
              <tr>
                <th scope="col" className="px-5 py-3 font-medium sm:px-6">Member</th>
                <th scope="col" className="whitespace-nowrap px-3 py-3 text-right font-medium">Orders</th>
                <th scope="col" className="hidden whitespace-nowrap px-3 py-3 text-right font-medium sm:table-cell">Visit days</th>
                <th scope="col" className="hidden whitespace-nowrap px-3 py-3 text-right font-medium md:table-cell">Last order</th>
                <th scope="col" className="whitespace-nowrap px-5 py-3 text-right font-medium sm:px-6">Order value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.map((member) => {
                const isExpanded = member.id === expanded;
                const profile = profiles?.get(member.id);
                return (
                  <Fragment key={member.id}>
                    <tr className="text-gray-700 hover:bg-gray-50/70">
                      <th scope="row" className="px-5 py-3 sm:px-6">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpanded(isExpanded ? null : member.id)}
                          className="inline-flex items-center gap-2 rounded text-left font-semibold text-gray-900 hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-600"
                        >
                          <span aria-hidden="true" className="text-indigo-600">{isExpanded ? "−" : "+"}</span>
                          <span className="min-w-0 wrap-break-word">
                            {member.name}
                            {profile && profile.category !== "unknown" && (
                              <span className="mt-0.5 block text-xs font-normal text-gray-500">{profileCategories[profile.category]}</span>
                            )}
                          </span>
                        </button>
                      </th>
                      <td className="px-3 py-3 text-right">{integer.format(member.orders.length)}</td>
                      <td className="hidden px-3 py-3 text-right sm:table-cell">{integer.format(member.days)}</td>
                      <td className="hidden whitespace-nowrap px-3 py-3 text-right md:table-cell">{formatDay(member.orders[0].date)}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-medium text-gray-950 sm:px-6">
                        {member.orders.some((order) => order.value !== null) ? formatCurrency(member.value) : "—"}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr>
                        <td colSpan={5} className="bg-indigo-50/50 px-5 py-4 sm:px-6">
                          <p className="mb-2 text-xs font-medium text-indigo-900">
                            {integer.format(member.days)} visit {member.days === 1 ? "day" : "days"} · Last order {formatDay(member.orders[0].date)}
                          </p>
                          {profile && <MemberProfileDetails profile={profile} />}
                          <ul className="max-h-52 divide-y divide-indigo-100 overflow-y-auto">
                            {member.orders.map((order) => (
                              <li key={order.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-xs text-gray-700">
                                <span className="w-12 shrink-0 font-medium">{formatDay(order.date)}</span>
                                <span className="min-w-24 flex-1 wrap-break-word">
                                  {order.items.map(({ name, quantity }) => integer.format(quantity) + " × " + name).join(" · ") || "No item details"}
                                </span>
                                <span className="whitespace-nowrap font-medium">{order.value === null ? "—" : formatCurrency(order.value)}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="border-t border-gray-100 px-5 py-8 text-sm text-gray-600 sm:px-6" role="status">
          {query || filter ? "No members match the current filters." : "No orders linked to a member ID in this period."}
        </p>
      )}
      {matches.length > pageSize && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-5 py-3 text-xs text-gray-600 sm:px-6">
          <span aria-live="polite">
            {integer.format(first + 1)}–{integer.format(first + visible.length)} of {integer.format(matches.length)} members
          </span>
          <div className="flex gap-2">
            <button type="button" className={control + " disabled:opacity-45"} disabled={page === 0} onClick={() => { setPage(page - 1); setExpanded(null); }}>Previous</button>
            <button type="button" className={control + " disabled:opacity-45"} disabled={first + visible.length >= matches.length} onClick={() => { setPage(page + 1); setExpanded(null); }}>Next</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Summary({ data }: { data: Analytics }) {
  const { member, guest } = data.totals;
  const average = (totals: typeof member) =>
    totals.ordersWithValue ? formatCurrency(totals.value / totals.ordersWithValue) : "—";
  const cards = [
    { title: "Member order share", value: percentage.format(member.orders / data.orderCount), detail: integer.format(member.orders) + " of " + integer.format(data.orderCount) + " served orders" },
    { title: "Active members", value: integer.format(data.members.length), detail: "Unique members who ordered" },
    { title: "Repeat members", value: data.members.length ? percentage.format(data.repeatMembers / data.members.length) : "—", detail: integer.format(data.repeatMembers) + " ordered on two or more days" },
    { title: "Avg. member order", value: average(member), detail: "Guest average " + average(guest) },
  ];

  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ title, value, detail }, index) => (
        <div key={title} className={"min-w-0 rounded-2xl border px-3 py-4 shadow-sm sm:px-5 " + (index === 0 ? "border-indigo-950 bg-indigo-950 text-white" : "border-gray-200/80 bg-white text-gray-950")}>
          <dt className={"text-sm font-medium " + (index === 0 ? "text-indigo-100" : "text-gray-600")}>{title}</dt>
          <dd className="mt-1 wrap-break-word text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{value}</dd>
          <dd className={"mt-1 text-xs leading-5 " + (index === 0 ? "text-indigo-200" : "text-gray-500")}>{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

function AnalyticsContent({ endDate, days, testing, onRetry }: {
  endDate: string;
  days: number;
  testing: boolean;
  onRetry: () => void;
}) {
  const { user } = useAuth();
  const [data, setData] = useState<Analytics | null>(null);
  const [failed, setFailed] = useState(false);
  const [profileData, setProfileData] = useState<Awaited<ReturnType<typeof fetchMemberProfiles>>>();
  const [profilesFailed, setProfilesFailed] = useState(false);
  const [profileFilter, setProfileFilter] = useState<ProfileFilter | null>(null);

  useEffect(() => {
    let active = true;
    fetchCustomerAnalytics(db, endDate, days).then(
      (result) => { if (active) setData(result); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [endDate, days]);

  useEffect(() => {
    if (!user || !data?.members.length) return;
    const controller = new AbortController();
    user.getIdToken()
      .then((token) => fetchMemberProfiles(
        data.members.map(({ id }) => id),
        { testing, asOf: endDate }, token, controller.signal,
      ))
      .then(
        (result) => { if (!controller.signal.aborted) setProfileData(result); },
        () => { if (!controller.signal.aborted) setProfilesFailed(true); },
      );
    return () => controller.abort();
  }, [data, endDate, testing, user]);

  if (failed) {
    return (
      <div className={panel + " p-6"}>
        <p role="alert" className="text-sm text-gray-700">Couldn’t load served orders. Please try again.</p>
        <button type="button" onClick={onRetry} className={control + " mt-3"}>Try again</button>
      </div>
    );
  }
  if (!data) {
    return (
      <div role="status">
        <span className="sr-only">Loading customer analytics</span>
        <div aria-hidden="true" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[1, 2, 3, 4].map((item) => <div key={item} className="h-28 animate-pulse rounded-2xl bg-gray-200/60 motion-reduce:animate-none" />)}
        </div>
      </div>
    );
  }
  if (!data.orderCount) {
    return (
      <div role="status" className={panel + " px-6 py-10 text-center"}>
        <h2 className="font-semibold text-gray-950">No served orders</h2>
        <p className="mt-1 text-sm text-gray-600">Select a different period to see customer activity.</p>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <Summary data={data} />
      <div className="grid items-stretch gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <OrderActivity data={data} />
        <PopularItems items={data.memberItems} />
      </div>
      {profileData ? (
        <MemberProfileAnalytics
          members={data.members}
          profiles={profileData.profiles}
          incompleteSources={profileData.incompleteSources}
          filter={profileFilter}
          onFilter={setProfileFilter}
        />
      ) : data.members.length > 0 && (
        <section aria-label="Member profiles" className={panel + " p-5 text-sm text-gray-600"}>
          {profileData === null ? "Member profile breakdowns are available to dashboard admins." : (
            <p role="status">
              {profilesFailed ? "Member profiles couldn’t be loaded. Refresh to try again." : "Loading member profiles…"}
            </p>
          )}
        </section>
      )}
      <MemberTable
        key={JSON.stringify(profileFilter)}
        members={data.members}
        profiles={profileData?.profiles}
        filter={profileFilter}
        onClearFilter={() => setProfileFilter(null)}
      />
      {data.unlinkedMemberOrders > 0 && (
        <p className="text-xs text-gray-600">
          {integer.format(data.unlinkedMemberOrders)} member {data.unlinkedMemberOrders === 1 ? "order has" : "orders have"} no member ID and could not be included in member activity or repeat-visit counts.
        </p>
      )}
    </div>
  );
}

export default function CustomerAnalyticsPage() {
  const { isTestingMode, isTestingModeReady, toggleTestingMode } = useTestingMode();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [days, setDays] = useState(7);
  const [endDate, setEndDate] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const today = getTodayFormattedDate();
  const lastDay = endDate ?? today;
  const { dates } = getCustomerAnalyticsRange(lastDay, days);
  const reload = () => setRefresh((version) => version + 1);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <header className="border-b border-gray-200/80 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(true)}
              className="grid size-10 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="size-5">
                <path d="M3 5h14M3 10h14M3 15h14" />
              </svg>
            </button>
            <Image src="/assets/375_logo.png" alt="" width={28} height={28} />
            <span className="text-sm font-semibold text-gray-900">375 Dashboard</span>
          </div>
          <button
            type="button"
            aria-pressed={isTestingMode}
            onClick={toggleTestingMode}
            className={control + (isTestingMode ? " border-amber-300 bg-amber-50 text-amber-900" : "")}
          >
            Testing mode
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pt-7 pb-10 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold tracking-tight text-gray-950 sm:text-[2.15rem]">Customer Analytics</h1>
        <p className="mt-1.5 text-sm text-gray-600">Served orders by Jakarta date · {formatDateRange(dates[0], lastDay)}</p>
        <div className="mt-4 mb-5 flex flex-wrap items-end gap-x-3 gap-y-2.5">
          <div role="group" aria-label="Reporting period" className="flex rounded-xl border border-gray-200 bg-gray-100 p-0.5">
            {[7, 14, 30].map((period) => (
              <button
                key={period}
                type="button"
                aria-pressed={days === period}
                onClick={() => setDays(period)}
                className={"min-h-[34px] rounded-[9px] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 " + (days === period ? "bg-white text-indigo-800 shadow-xs" : "text-gray-600 hover:text-gray-950")}
              >
                {period} days
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
            Ending
            <input
              type="date"
              min="1000-01-01"
              max={today}
              value={lastDay}
              onChange={(event) => {
                const input = event.currentTarget;
                if (input.validity.valid) setEndDate(input.value || null);
              }}
              className={control + " min-w-0"}
            />
          </label>
          <button type="button" onClick={reload} className={control}>Refresh</button>
        </div>
        {isTestingModeReady && (
          <AnalyticsContent
            key={JSON.stringify([isTestingMode, lastDay, days, refresh])}
            endDate={lastDay}
            days={days}
            testing={isTestingMode}
            onRetry={reload}
          />
        )}
      </main>
    </div>
  );
}

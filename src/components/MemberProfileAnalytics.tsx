"use client";

import { useState } from "react";
import { formatCurrency } from "@/utils/formatters";
import {
  profileCategories,
  type MemberProfile,
  type ProfileCategory,
  type ProfileDimension,
  type ProfileFilter,
} from "@/utils/memberProfiles";

interface MemberActivity {
  id: string;
  value: number;
  orders: unknown[];
}

interface Dimension {
  key: ProfileDimension;
  label: string;
  note?: string;
}

interface Props {
  members: MemberActivity[];
  profiles: Map<string, MemberProfile>;
  incompleteSources: boolean;
  filter: ProfileFilter | null;
  onFilter: (filter: ProfileFilter | null) => void;
}

const dimensions: Record<ProfileCategory, Dimension[]> = {
  student: [
    { key: "faculty", label: "Faculty" },
    { key: "major", label: "Study program" },
    { key: "cohort", label: "Academic cohort", note: "Enrollment year from EduUnipdu" },
  ],
  employee: [
    { key: "department", label: "Department / work unit", note: "Department from confirmed Internal BAK matches" },
    { key: "workLocation", label: "Work location", note: "Location recorded at membership registration" },
    { key: "institution", label: "Institution" },
    { key: "ageBand", label: "Age group", note: "Age at the end of the selected period" },
  ],
  santri: [
    { key: "school", label: "School" },
    { key: "dormitory", label: "Asrama" },
  ],
  unknown: [],
};

const number = new Intl.NumberFormat("en-GB");
const card = "min-w-0 rounded-xl border border-gray-200/80 bg-white p-4";

function DimensionBreakdown({
  dimension, members, profiles, category, filter, onFilter,
}: {
  dimension: Dimension;
  members: MemberActivity[];
  profiles: Map<string, MemberProfile>;
  category: ProfileCategory;
  filter: ProfileFilter | null;
  onFilter: Props["onFilter"];
}) {
  const [showAll, setShowAll] = useState(false);
  const totals = new Map<string, { label: string; members: number; orders: number }>();
  for (const member of members) {
    const value = profiles.get(member.id)?.dimensions[dimension.key] ?? "";
    const row = totals.get(value) ?? { label: value || "Not recorded", members: 0, orders: 0 };
    row.members += 1;
    row.orders += member.orders.length;
    totals.set(value, row);
  }
  const rows = Array.from(totals.entries()).filter(([value]) => value);
  rows.sort(([a, left], [b, right]) =>
    dimension.key === "cohort" ? b.localeCompare(a) : right.members - left.members || left.label.localeCompare(right.label),
  );
  const missing = totals.get("");
  const visible = [...(showAll ? rows : rows.slice(0, 5)), ...(missing ? [["", missing] as const] : [])];

  return (
    <div className={card}>
      <h3 className="text-sm font-semibold text-gray-950">{dimension.label}</h3>
      {dimension.note && <p className="mt-1 text-xs leading-relaxed text-gray-600">{dimension.note}</p>}
      {members.length === 0 ? (
        <p className="mt-4 text-sm text-gray-600">No members in this period.</p>
      ) : (
        <div className="mt-4">
          <div aria-hidden="true" className="mb-1 grid grid-cols-[minmax(0,1fr)_3.5rem_3rem] gap-1 px-2 text-right text-[11px] font-medium text-gray-500">
            <span />
            <span>Members</span>
            <span>Orders</span>
          </div>
          <ul className="space-y-0.5">
            {visible.map(([value, row]) => {
              const selected = filter?.category === category && filter.dimension === dimension.key && filter.value === value;
              return (
                <li key={value}>
                  <button
                    type="button"
                    aria-label={row.label + ", " + row.members + " members, " + row.orders + " orders"}
                    aria-pressed={selected}
                    onClick={() => onFilter(selected ? null : {
                      category, dimension: dimension.key, value,
                      label: dimension.label + " · " + row.label,
                    })}
                    className={"grid w-full grid-cols-[minmax(0,1fr)_3.5rem_3rem] items-center gap-1 rounded-lg px-2 py-2 text-right text-xs tabular-nums focus-visible:outline-2 focus-visible:outline-indigo-600 "
                      + (selected ? "bg-indigo-100 text-indigo-950" : "text-gray-700 hover:bg-indigo-50")}
                  >
                    <span className="min-w-0 text-left">
                      <span className="block wrap-break-word font-medium">{row.label}</span>
                      <span aria-hidden="true" className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-gray-100">
                        <span className={"block h-full rounded-full " + (value ? "bg-indigo-500" : "bg-gray-400")} style={{ width: row.members / members.length * 100 + "%" }} />
                      </span>
                    </span>
                    <span>{number.format(row.members)}</span>
                    <span>{number.format(row.orders)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length > 5 && (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
              className="mt-2 rounded px-2 py-1 text-xs font-medium text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              {showAll ? "Show fewer" : "Show all " + rows.length}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function MemberProfileDetails({ profile }: { profile: MemberProfile }) {
  const fields = dimensions[profile.category].filter(
    ({ key }) => key !== "ageBand" && profile.dimensions[key],
  );
  if (!fields.length && profile.age === null) return null;
  return (
    <dl className="mb-3 flex flex-wrap gap-x-5 gap-y-2 rounded-lg border border-indigo-100 bg-white/80 p-3 text-xs">
      {fields.map(({ key, label }) => (
        <div key={key} className="min-w-0">
          <dt className="text-gray-600">{label}</dt>
          <dd className="mt-0.5 wrap-break-word font-medium text-gray-900">{profile.dimensions[key]}</dd>
        </div>
      ))}
      {profile.age !== null && (
        <div>
          <dt className="text-gray-600">Age at period end</dt>
          <dd className="mt-0.5 font-medium text-gray-900">{profile.age} years</dd>
        </div>
      )}
    </dl>
  );
}

export default function MemberProfileAnalytics({
  members, profiles, incompleteSources, filter, onFilter,
}: Props) {
  const grouped: Record<ProfileCategory, MemberActivity[]> = { student: [], employee: [], santri: [], unknown: [] };
  for (const member of members) grouped[profiles.get(member.id)?.category ?? "unknown"].push(member);
  const [category, setCategory] = useState<ProfileCategory>(
    grouped.student.length ? "student" : grouped.employee.length ? "employee" : grouped.santri.length ? "santri" : "unknown",
  );
  const group = grouped[category];
  const orders = group.reduce((total, member) => total + member.orders.length, 0);
  const value = group.reduce((total, member) => total + member.value, 0);
  const categorySelected = filter?.category === category && !filter.dimension;

  return (
    <section aria-labelledby="member-profiles" className="rounded-2xl border border-gray-200/80 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="member-profiles" className="text-base font-semibold text-gray-950">Member profiles</h2>
        <p className="text-xs font-medium text-gray-600">{number.format(profiles.size)} of {number.format(members.length)} active members linked to a profile</p>
      </div>
      <div role="group" aria-label="Member categories" className="mt-4 flex flex-wrap gap-2">
        {(Object.keys(grouped) as ProfileCategory[])
          .filter((key) => key === "student" || key === "employee" || grouped[key].length > 0)
          .map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={category === key}
              onClick={() => { setCategory(key); onFilter(null); }}
              className={"flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 "
                + (category === key ? "border-indigo-200 bg-indigo-50 text-indigo-900" : "border-gray-200 text-gray-700 hover:bg-gray-50")}
            >
              {profileCategories[key]}
              <span className="rounded bg-white/90 px-1.5 text-xs tabular-nums text-gray-700">{number.format(grouped[key].length)}</span>
            </button>
          ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600">
        <p className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
          <span><strong className="text-gray-950">{number.format(group.length)}</strong> active members</span>
          <span><strong className="text-gray-950">{number.format(orders)}</strong> orders</span>
          <span><strong className="text-gray-950">{formatCurrency(value)}</strong> order value</span>
        </p>
        {group.length > 0 && (
          <button
            type="button"
            aria-pressed={categorySelected}
            onClick={() => onFilter(categorySelected ? null : { category, label: profileCategories[category] })}
            className="rounded font-medium text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            {categorySelected ? "Clear category filter" : "Filter member activity"}
          </button>
        )}
      </div>
      {filter && (
        <a href="#member-activity" className="mt-3 inline-block rounded text-sm font-medium text-indigo-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600">
          View filtered member activity
        </a>
      )}
      {dimensions[category].length > 0 && (
        <div className={"mt-4 grid gap-3 sm:grid-cols-2 " + (category === "student" ? "xl:grid-cols-3" : "")}>
          {dimensions[category].map((dimension) => (
            <DimensionBreakdown
              key={dimension.key}
              dimension={dimension}
              members={group}
              profiles={profiles}
              category={category}
              filter={filter}
              onFilter={onFilter}
            />
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-gray-600">
        Select a breakdown row to filter Member activity. Faculty and work details reflect the latest profile records.
      </p>
      {incompleteSources && (
        <p role="status" className="mt-2 text-xs text-amber-800">
          Some academic or employee records could not be loaded. Their fields are shown as not recorded.
        </p>
      )}
    </section>
  );
}

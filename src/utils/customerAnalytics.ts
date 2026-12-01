import {
  collection,
  getDocsFromServer,
  orderBy,
  query,
  Timestamp,
  where,
  type DocumentData,
  type Firestore,
} from "firebase/firestore";
import { getOrderDedupeKey } from "./hourlyHistogramUtils";
import { getCollectionPath } from "./testingMode";

const DAY_MS = 86_400_000;
const jakartaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" });

export type OrderGroup = "member" | "guest" | "unclassified";

interface MenuQuantity {
  name: string;
  quantity: number;
}

interface OrderTotals {
  orders: number;
  value: number;
  ordersWithValue: number;
}

interface MemberOrder {
  id: string;
  date: string;
  value: number | null;
  items: MenuQuantity[];
}

interface ActiveMember {
  id: string;
  name: string;
  lastServedAt: number;
  days: number;
  value: number;
  orders: MemberOrder[];
}

function addTotals(totals: OrderTotals, value: number | null) {
  totals.orders += 1;
  if (value !== null) {
    totals.value += value;
    totals.ordersWithValue += 1;
  }
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function addItem(items: Map<string, MenuQuantity>, name: string, quantity: number) {
  const key = name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
  const existing = items.get(key);
  if (existing) {
    existing.quantity += quantity;
  } else {
    items.set(key, { name, quantity });
  }
}

function sortItems(items: Map<string, MenuQuantity>) {
  return Array.from(items.values()).sort(
    (a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name),
  );
}

function readItems(value: unknown) {
  const items = new Map<string, MenuQuantity>();
  if (Array.isArray(value)) {
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const name = text(item.namaPesanan);
      const quantity =
        finiteNumber(item.quantity) ??
        ((finiteNumber(item.dineInQuantity) ?? 0) + (finiteNumber(item.takeAwayQuantity) ?? 0));
      if (name && quantity > 0) addItem(items, name, quantity);
    }
  }
  return sortItems(items);
}

export function getCustomerAnalyticsRange(endDate: string, days: number) {
  const lastDay = Date.parse(endDate + "T00:00:00+07:00");
  const startMs = lastDay - (days - 1) * DAY_MS;
  return {
    startMs,
    endMs: lastDay + DAY_MS,
    dates: Array.from({ length: days }, (_, index) =>
      jakartaDate.format(startMs + index * DAY_MS),
    ),
  };
}

export function summarizeCustomerOrders(
  records: { id: string; data: DocumentData }[],
  dates: string[],
) {
  const daily = dates.map((date) => ({ date, member: 0, guest: 0, unclassified: 0 }));
  const dayByDate = new Map(daily.map((day) => [day.date, day]));
  const totals: Record<OrderGroup, OrderTotals> = {
    member: { orders: 0, value: 0, ordersWithValue: 0 },
    guest: { orders: 0, value: 0, ordersWithValue: 0 },
    unclassified: { orders: 0, value: 0, ordersWithValue: 0 },
  };
  const seenOrders = new Set<string>();
  const members = new Map<string, ActiveMember>();
  const memberItems = new Map<string, MenuQuantity>();
  let unlinkedMemberOrders = 0;

  // Records arrive newest first. Keep the latest archived copy of each order.
  for (const { id, data } of records) {
    if (!(data.timestampServe instanceof Timestamp)) continue;
    const servedAt = data.timestampServe.toMillis();
    const date = jakartaDate.format(servedAt);
    const day = dayByDate.get(date);
    if (!day) continue;

    // Ticket numbers can be reused. Without an original order time, only the
    // archive document ID is safe to use.
    const hasOrderTime = text(data.waktuPesan) || data.waktuPesan instanceof Timestamp;
    const key = hasOrderTime ? getOrderDedupeKey(id, data) : id;
    if (seenOrders.has(key)) continue;
    seenOrders.add(key);

    const memberId = text(data.memberId);
    let group: OrderGroup = "unclassified";
    if (data.isMember === false) group = "guest";
    else if (data.isMember === true || memberId) group = "member";

    const value = finiteNumber(data.total);
    day[group] += 1;
    addTotals(totals[group], value);
    if (group !== "member") continue;

    const items = readItems(data.orderItems);
    for (const item of items) addItem(memberItems, item.name, item.quantity);
    if (!memberId) {
      unlinkedMemberOrders += 1;
      continue;
    }

    const name = text(data.namaCustomer);
    const member = members.get(memberId) ?? {
      id: memberId,
      name,
      lastServedAt: servedAt,
      days: 0,
      value: 0,
      orders: [],
    };
    if (!member.name && name) member.name = name;
    if (member.orders.at(-1)?.date !== date) member.days += 1;
    member.value += value ?? 0;
    member.orders.push({ id, date, value, items });
    members.set(memberId, member);
  }

  const activeMembers = Array.from(members.values());
  return {
    daily,
    totals,
    members: activeMembers.map((member) => ({
      ...member,
      name: member.name || "Unnamed member",
    })),
    memberItems: sortItems(memberItems),
    orderCount: seenOrders.size,
    repeatMembers: activeMembers.filter((member) => member.days > 1).length,
    unlinkedMemberOrders,
  };
}

export async function fetchCustomerAnalytics(db: Firestore, endDate: string, days: number) {
  const { startMs, endMs, dates } = getCustomerAnalyticsRange(endDate, days);
  const orders = query(
    collection(db, getCollectionPath("RecentlyServed")),
    where("timestampServe", ">=", Timestamp.fromMillis(startMs)),
    where("timestampServe", "<", Timestamp.fromMillis(endMs)),
    orderBy("timestampServe", "desc"),
  );
  const snapshot = await getDocsFromServer(orders);
  return summarizeCustomerOrders(
    snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })),
    dates,
  );
}

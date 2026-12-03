import { NextResponse } from "next/server";
import { jakartaDateKey } from "@/utils/jakartaDates";
import { FIRST_PAYROLL_WEEK, isPayrollMonday, weekStartFor } from "@/utils/payroll";
import { PayrollFirestore, PayrollFirestoreError } from "@/server/payrollFirestore";
import { loadPayroll, readDraft, writePayroll } from "@/server/weeklyPayroll";
import { syncPayrollBalance } from "@/server/payrollBalance";

export const maxDuration = 60;

function response(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function uidFromBearer(authorization: string | null): string | null {
  const match = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]*)$/.exec(authorization ?? "");
  if (!match) return null;
  try {
    const { sub } = JSON.parse(Buffer.from(match[2], "base64url").toString("utf8"));
    return typeof sub === "string" && /^[\w-]{1,128}$/.test(sub) ? sub : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const uid = uidFromBearer(authorization);
  if (!uid || !authorization) return response({ error: "sign-in-required" }, 401);

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return response({ error: "invalid-request" }, 400);
  const { action, testing, weekStart, draft, revision, reviewToken } = body as Record<string, unknown>;
  if (typeof testing !== "boolean") return response({ error: "invalid-request" }, 400);
  try {
    const db = new PayrollFirestore(authorization, testing);
    // Firestore verifies the bearer token and only allows a user to fetch
    // their own marker. The UID decoded above only identifies that document.
    const owner = db.name("PayrollOwners", uid);
    if ((await db.get([owner])).get(owner)?.data.enabled !== true) return response({ error: "owner-required" }, 403);
    if (action === "access") return response({ allowed: true });
    if (!isPayrollMonday(weekStart) || (!testing && weekStart < FIRST_PAYROLL_WEEK)
      || weekStart > weekStartFor(jakartaDateKey())) return response({ error: "invalid-week" }, 400);

    if (action === "load") return response({ view: await loadPayroll(db, weekStart) });
    if (action === "sync") {
      const view = await syncPayrollBalance(db, weekStart);
      return view ? response({ view }) : response({ error: "payroll-not-finalized" }, 409);
    }
    if (action === "save") {
      const validDraft = readDraft(draft, weekStart);
      if (!validDraft || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
        return response({ error: "invalid-attendance" }, 400);
      }
      const result = await writePayroll(db, weekStart, uid, { action, draft: validDraft, revision });
      return response(result, result.code ? 409 : 200);
    }
    if (action === "post" && typeof reviewToken === "string" && /^[\w-]{43}$/.test(reviewToken)) {
      const result = await writePayroll(db, weekStart, uid, { action, reviewToken });
      return response(result, result.code ? 409 : 200);
    }
    return response({ error: "invalid-request" }, 400);
  } catch (error) {
    if (error instanceof PayrollFirestoreError) {
      if (error.status === 401) return response({ error: "sign-in-required" }, 401);
      if (error.status === 403) return response({ error: "owner-required" }, 403);
    }
    console.error("Payroll request failed", { action, error });
    return response({ error: "payroll-unavailable" }, 503);
  }
}

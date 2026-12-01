import { NextResponse } from "next/server";
import { PROFILE_BATCH_SIZE, type MemberProfileResponse } from "@/utils/memberProfiles";
import { batchGet, FirestoreReadError, firestoreText, runQuery } from "@/server/analyticsFirestore";
import {
  loadEmployeeAffiliations,
  loadStudentAffiliations,
  type ProfileIdentity,
} from "@/server/memberAffiliations";
import { isReportingDate, memberCategory, readMemberProfile } from "@/server/memberProfileDetails";

const profileFields = [
  "category", "faculty", "major", "enrollmentYear", "institution", "department",
  "workLocation", "dateOfBirth", "unitEducation", "asrama",
];
const identityFields = ["email", "fullName", "phoneNumber"];

const response = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

function isMemberId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && Buffer.byteLength(value) <= 1500
    && !value.includes("/") && value !== "." && value !== ".." && !/^__.*__$/.test(value);
}

export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization || !/^Bearer \S+$/.test(authorization)) return response({ error: "sign-in-required" }, 401);

  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object") return response({ error: "invalid-request" }, 400);

  const { ids, testing, asOf } = payload as Record<string, unknown>;
  if (!Array.isArray(ids) || !ids.length || ids.length > PROFILE_BATCH_SIZE
      || typeof testing !== "boolean" || !isReportingDate(asOf)) {
    return response({ error: "invalid-request" }, 400);
  }
  const memberIds = [...new Set(ids.filter(isMemberId))];
  if (!memberIds.length) {
    return response({ profiles: [], affiliations: "disabled" } satisfies MemberProfileResponse);
  }

  const source = {
    project: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? "",
    database: "(default)",
  };
  const headers = { Authorization: authorization };
  const signal = AbortSignal.timeout(15_000);
  const prefix = testing ? "zTesting_" : "";
  try {
    // Reuse the existing admin-only POS rules. Read only a document key, and
    // never use the university/HR credential to authorize a dashboard user.
    await runQuery(source, headers, prefix + "memberProgramOperations", ["__name__"], signal);

    const enabled = !testing && process.env.CUSTOMER_ANALYTICS_AFFILIATIONS === "true";
    const fields = enabled ? [...profileFields, ...identityFields] : profileFields;
    const members = await batchGet(source, headers, prefix + "Members", memberIds, fields, signal);
    const entries = members.map(({ id, fields }) => ({
      id,
      fields,
      category: memberCategory(fields),
      identity: {
        email: firestoreText(fields, "email"),
        name: firestoreText(fields, "fullName"),
        phone: firestoreText(fields, "phoneNumber"),
      } satisfies ProfileIdentity,
    }));

    const students = entries.filter(({ category }) => category === "student").map(({ identity }) => identity);
    const employees = entries.filter(({ category }) => category === "employee").map(({ identity }) => identity);
    const [studentLookup, employeeLookup] = enabled
      ? await Promise.allSettled([
        loadStudentAffiliations(students, signal),
        loadEmployeeAffiliations(employees, signal),
      ])
      : [];

    const affiliations = !enabled ? "disabled"
      : studentLookup?.status === "fulfilled" && employeeLookup?.status === "fulfilled" ? "live" : "partial";
    const profiles: MemberProfileResponse["profiles"] = entries.map(({ id, fields, category, identity }) => {
      const cohort = category === "student" && studentLookup?.status === "fulfilled" ? studentLookup.value(identity) : "";
      const employee = category === "employee" && employeeLookup?.status === "fulfilled" ? employeeLookup.value(identity) : null;
      return [id, readMemberProfile(fields, asOf, { cohort, ...employee })];
    });
    return response({ profiles, affiliations } satisfies MemberProfileResponse);
  } catch (error) {
    if (error instanceof FirestoreReadError) {
      if (error.status === 401) return response({ error: "sign-in-required" }, 401);
      if (error.status === 403) return response({ error: "admin-required" }, 403);
    }
    return response({ error: "profiles-unavailable" }, 502);
  }
}

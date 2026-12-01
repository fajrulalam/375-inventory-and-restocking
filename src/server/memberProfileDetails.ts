import type { MemberProfile, ProfileCategory } from "@/utils/memberProfiles";
import { firestoreField, firestoreText, type FirestoreFields } from "./analyticsFirestore";

export function memberCategory(fields: FirestoreFields): ProfileCategory {
  const value = firestoreText(fields, "category").toLowerCase();
  if (value === "mahasiswa") return "student";
  if (value === "santri") return "santri";
  if (/\b(staff?|guru|dosen)\b/.test(value)) return "employee";
  return "unknown";
}

function calendarDate(value: string) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const legacy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  const key = iso ? value : legacy ? legacy[3] + "-" + legacy[2] + "-" + legacy[1] : "";
  if (!key || key.startsWith("0000")) return null;
  const date = new Date(key + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === key ? key : null;
}

export function isReportingDate(value: unknown): value is string {
  return typeof value === "string" && calendarDate(value) === value;
}

export function ageOn(birthDate: string, reportDate: string) {
  const birth = calendarDate(birthDate);
  if (!birth) return null;
  const beforeBirthday = reportDate.slice(5) < birth.slice(5);
  const age = Number(reportDate.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(beforeBirthday);
  return age >= 0 && age <= 120 ? age : null;
}

function ageBand(age: number | null) {
  if (age === null) return "";
  if (age < 25) return "Under 25";
  if (age >= 65) return "65+";
  const low = 25 + Math.floor((age - 25) / 10) * 10;
  return low + "–" + (low + 9);
}

function cohortYear(value: string, reportDate: string) {
  return /^(19|20)\d{2}$/.test(value) && value <= reportDate.slice(0, 4) ? value : "";
}

export function readMemberProfile(
  fields: FirestoreFields,
  reportDate: string,
  affiliation: { cohort?: string; department?: string; birthDate?: string },
): MemberProfile {
  const category = memberCategory(fields);
  const read = (field: string) => firestoreText(fields, field);
  if (category === "student") {
    const storedCohort = firestoreField(fields, "enrollmentYear")?.integerValue ?? read("enrollmentYear");
    return {
      category,
      age: null,
      dimensions: {
        faculty: read("faculty"),
        major: read("major"),
        cohort: cohortYear(String(storedCohort), reportDate) || cohortYear(affiliation.cohort ?? "", reportDate),
      },
    };
  }
  if (category === "employee") {
    const reportedAge = ageOn(read("dateOfBirth"), reportDate);
    const age = reportedAge ?? ageOn(affiliation.birthDate ?? "", reportDate);
    return {
      category,
      age,
      dimensions: {
        institution: read("institution"),
        department: read("department") || affiliation.department || "",
        workLocation: read("workLocation"),
        ageBand: ageBand(age),
      },
    };
  }
  return {
    category,
    age: null,
    dimensions: category === "santri" ? { school: read("unitEducation"), dormitory: read("asrama") } : {},
  };
}

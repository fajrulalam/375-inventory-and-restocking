import { GoogleAuth } from "google-auth-library";
import { firestoreField, firestoreText, runQuery, type FirestoreFields, type ProjectRef } from "./analyticsFirestore";

const university = { project: "pmbunipdu-d6a41", database: "eduunipdu" };
const personnel = { project: "internal-bak", database: "(default)" };
let auth: GoogleAuth | undefined;

function googleAuth() {
  const configured = process.env.CUSTOMER_ANALYTICS_GOOGLE_CREDENTIALS;
  auth ??= new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/datastore"],
    credentials: configured ? JSON.parse(configured) : undefined,
  });
  return auth;
}

export interface ProfileIdentity {
  email: string;
  name: string;
  phone: string;
}

const normalizeName = (name: string) => name.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

function normalizeStaffName(name: string) {
  const parts = normalizeName(name)
    .replace(/^(?:(?:prof|dr|drs|dra|h|hj|ir)\.?\s+)+/, "")
    .replace(/\./g, "")
    .split(",")
    .map((part) => part.trim());
  // HR often stores degrees after a comma. Keep other name components so a
  // match still requires the same full name and unique registered email.
  const credentialSuffix = /^(?:(?:[smd][a-z]{1,7}|phd|apt|ak|ners|ciq|cpa)\s*)+$/;
  while (parts.length > 1 && credentialSuffix.test(parts.at(-1) ?? "")) parts.pop();
  return parts.join(", ");
}

function normalizePhone(value: string) {
  const number = value.replace(/\D/g, "").replace(/^(?:62|0)/, "");
  return number.length >= 8 && new Set(number).size > 2 ? number : "";
}

function indexByEmail(records: FirestoreFields[], path: string) {
  const byEmail = new Map<string, FirestoreFields[]>();
  for (const record of records) {
    const email = firestoreText(record, path).toLowerCase();
    if (!email) continue;
    const matches = byEmail.get(email) ?? [];
    matches.push(record);
    byEmail.set(email, matches);
  }
  return byEmail;
}

async function findByEmail(
  source: ProjectRef,
  collection: string,
  fields: string[],
  emailField: string,
  identities: ProfileIdentity[],
  signal: AbortSignal,
) {
  // Try the registered spelling as well as lowercase for older profiles.
  const emails = Array.from(new Set(identities.flatMap(({ email }) => [email, email.toLowerCase()]).filter(Boolean)));
  if (!emails.length) return [];
  const headers = await googleAuth().getRequestHeaders();
  const queries = [];
  for (let start = 0; start < emails.length; start += 30) {
    queries.push(runQuery(source, headers, collection, fields, signal, { emailField, emails: emails.slice(start, start + 30) }));
  }
  return (await Promise.all(queries)).flat();
}

export async function loadStudentAffiliations(identities: ProfileIdentity[], signal: AbortSignal) {
  const rows = await findByEmail(university, "SuperappMahasiswa", ["email", "fullName", "active", "tahunMasuk"], "email", identities, signal);
  const active = rows.filter((row) => firestoreField(row, "active")?.booleanValue === true);
  const byEmail = indexByEmail(active, "email");

  return (identity: ProfileIdentity) => {
    const matches = byEmail.get(identity.email.toLowerCase()) ?? [];
    if (matches.length !== 1 || !identity.name) return "";
    const [row] = matches;
    if (normalizeName(firestoreText(row, "fullName")) !== normalizeName(identity.name)) return "";
    return String(firestoreField(row, "tahunMasuk")?.integerValue ?? firestoreText(row, "tahunMasuk"));
  };
}

const employeeFields = [
  "personal_info.email", "personal_info.name", "personal_info.phone", "personal_info.birth_date",
  "personal_info.status", "flags.isActive", "employment.status",
  "employment_profile.department_unit", "employment.unit",
];

export async function loadEmployeeAffiliations(identities: ProfileIdentity[], signal: AbortSignal) {
  const sources = ["Employees_Loyalis", "Employees_WhiteCollar", "Employees_BlueCollar"];
  const rows = (await Promise.all(sources.map((collection) =>
    findByEmail(personnel, collection, employeeFields, "personal_info.email", identities, signal),
  ))).flat();
  const active = rows.filter((row) => {
    const status = firestoreText(row, "personal_info.status") || firestoreText(row, "employment.status");
    return status ? ["aktif", "active"].includes(status.toLowerCase()) : firestoreField(row, "flags.isActive")?.booleanValue !== false;
  });
  const byEmail = indexByEmail(active, "personal_info.email");

  return (identity: ProfileIdentity) => {
    const matches = byEmail.get(identity.email.toLowerCase()) ?? [];
    if (matches.length !== 1) return null;
    const [row] = matches;
    const phone = normalizePhone(identity.phone);
    const samePhone = phone && phone === normalizePhone(firestoreText(row, "personal_info.phone"));
    const name = normalizeStaffName(identity.name);
    const sameName = name && name === normalizeStaffName(firestoreText(row, "personal_info.name"));
    if (!samePhone && !sameName) return null;
    return {
      department: firestoreText(row, "employment_profile.department_unit") || firestoreText(row, "employment.unit"),
      birthDate: firestoreText(row, "personal_info.birth_date"),
    };
  };
}

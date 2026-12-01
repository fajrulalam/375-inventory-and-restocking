interface FirestoreValue {
  stringValue?: string;
  integerValue?: string | number;
  booleanValue?: boolean;
  mapValue?: { fields?: FirestoreFields };
}

type FirestoreFields = Record<string, FirestoreValue>;

interface FirestoreDocument {
  name: string;
  fields?: FirestoreFields;
}

export interface ProjectRef {
  project: string;
  database: string;
}

export function documentsRoot({ project, database }: ProjectRef) {
  return 'projects/' + project + '/databases/' + database + '/documents';
}

export function firestoreText(fields: FirestoreFields | undefined, path: string) {
  return firestoreField(fields, path)?.stringValue?.trim() ?? "";
}

export function firestoreField(fields: FirestoreFields | undefined, path: string) {
  const parts = path.split(".");
  let value: FirestoreValue | undefined;
  for (const part of parts) {
    value = fields?.[part];
    fields = value?.mapValue?.fields;
  }
  return value;
}

export class FirestoreReadError extends Error {
  constructor(readonly status: number) {
    super("Firestore read failed (" + status + ")");
  }
}

async function firestoreRead<T>(
  source: ProjectRef,
  headers: HeadersInit,
  method: "batchGet" | "runQuery",
  body: object,
  signal: AbortSignal,
): Promise<T> {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Content-Type", "application/json");
  const response = await fetch("https://firestore.googleapis.com/v1/" + documentsRoot(source) + ":" + method, {
    method: "POST",
    headers: requestHeaders,
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new FirestoreReadError(response.status);
  return response.json();
}

export async function batchGet(
  source: ProjectRef,
  headers: HeadersInit,
  collection: string,
  ids: string[],
  fields: string[],
  signal: AbortSignal,
) {
  const prefix = documentsRoot(source) + "/" + collection + "/";
  const results = await firestoreRead<{ found?: FirestoreDocument; missing?: string }[]>(
    source, headers, "batchGet",
    { documents: ids.map((id) => prefix + id), mask: { fieldPaths: fields } },
    signal,
  );
  return results.flatMap(({ found }) =>
    found ? [{ id: found.name.slice(prefix.length), fields: found.fields ?? {} }] : [],
  );
}

export async function runQuery(
  source: ProjectRef,
  headers: HeadersInit,
  collection: string,
  fields: string[],
  signal: AbortSignal,
  options?: { emailField: string; emails: string[] },
) {
  const structuredQuery = {
    from: [{ collectionId: collection }],
    select: { fields: fields.map((fieldPath) => ({ fieldPath })) },
    ...(options
      ? {
        where: {
          fieldFilter: {
            field: { fieldPath: options.emailField },
            op: "IN",
            value: { arrayValue: { values: options.emails.map((stringValue) => ({ stringValue })) } },
          },
        },
      }
      : { limit: 1 }),
  };
  const results = await firestoreRead<{ document?: FirestoreDocument }[]>(
    source, headers, "runQuery", { structuredQuery }, signal,
  );
  return results.flatMap(({ document }) => document ? [document.fields ?? {}] : []);
}

export type { FirestoreFields };

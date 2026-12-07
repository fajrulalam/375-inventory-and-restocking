type Value = {
  stringValue?: string;
  integerValue?: string | number;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  referenceValue?: string;
  arrayValue?: { values?: Value[] };
  mapValue?: { fields?: Fields };
};

export type Fields = Record<string, Value>;
interface WireDocument { name: string; fields?: Fields; updateTime?: string }
export interface PayrollDocument { name: string; id: string; data: Record<string, unknown> }
type Filter = { fieldFilter: { field: { fieldPath: string }; op: string; value: Value } };

export class PayrollFirestoreError extends Error {
  constructor(readonly status: number, readonly code?: string) {
    super(`Firestore ${code ?? status}`);
  }
}

function unpack(value: Value): unknown {
  if (value.integerValue !== undefined) return Number(value.integerValue);
  if (value.arrayValue) return (value.arrayValue.values ?? []).map(unpack);
  if (value.mapValue) return unpackFields(value.mapValue.fields);
  return value.stringValue ?? value.doubleValue ?? value.booleanValue ?? value.timestampValue ?? value.nullValue;
}

function unpackFields(fields: Fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, unpack(value)]));
}

function unpackDocument({ name, fields }: WireDocument): PayrollDocument {
  return { name, id: name.slice(name.lastIndexOf("/") + 1), data: unpackFields(fields) };
}

function pack(value: unknown): Value {
  if (value === null) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number" && Number.isSafeInteger(value)) return { integerValue: String(value) };
  if (typeof value === "number" && Number.isFinite(value) && !Number.isInteger(value)) return { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(pack) } };
  if (value && typeof value === "object") return { mapValue: { fields: packFields(value) } };
  throw new Error("Unsupported payroll document field");
}

function packFields(data: object): Fields {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, pack(value)]));
}

export function fieldFilter(fieldPath: string, op: string, value: Value): Filter {
  return { fieldFilter: { field: { fieldPath }, op, value } };
}

type Precondition = { exists: false } | { updateTime: string };

interface Write {
  update: WireDocument;
  updateMask?: { fieldPaths: string[] };
  currentDocument?: Precondition;
}

export class PayrollTransaction {
  private readonly versions = new Map<string, string | null>();

  record(name: string, updateTime: string | null) {
    if (this.versions.has(name) && this.versions.get(name) !== updateTime) {
      throw new PayrollFirestoreError(409, "ABORTED");
    }
    this.versions.set(name, updateTime);
  }

  recordDocument(document: WireDocument) {
    if (!document.updateTime) throw new Error("Firestore did not return the document version");
    this.record(document.name, document.updateTime);
  }

  commitWrites(writes: Write[]) {
    const remaining = new Map(this.versions);
    const updates = writes.map((write) => {
      const version = remaining.get(write.update.name);
      remaining.delete(write.update.name);
      return {
        ...write,
        currentDocument: write.currentDocument
          ?? (version === undefined ? undefined : this.precondition(version)),
      };
    });
    const checks = [...remaining].map(([name, version]) => ({
      verify: name, currentDocument: this.precondition(version),
    }));
    return [...updates, ...checks];
  }

  private precondition(version: string | null): Precondition {
    return version === null ? { exists: false } : { updateTime: version };
  }
}

export class PayrollFirestore {
  private readonly root: string;
  private readonly origin: string;

  constructor(private readonly authorization: string, private readonly testing: boolean) {
    const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
    if (!project) throw new Error("Firebase project is missing");
    this.root = `projects/${project}/databases/(default)/documents`;
    this.origin = process.env.FIRESTORE_EMULATOR_HOST
      ? `http://${process.env.FIRESTORE_EMULATOR_HOST}`
      : "https://firestore.googleapis.com";
  }

  private async call<T>(method: string, body: object): Promise<T> {
    const response = await fetch(`${this.origin}/v1/${this.root}:${method}`, {
      method: "POST",
      headers: { Authorization: this.authorization, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new PayrollFirestoreError(response.status, error?.error?.status);
    }
    return response.json();
  }

  collection(collection: string) {
    return this.testing ? `zTesting_${collection}` : collection;
  }

  name(collection: string, id: string) {
    // The same owner authorization governs both data modes.
    const path = collection === "PayrollOwners" ? collection : this.collection(collection);
    return `${this.root}/${path}/${id}`;
  }

  async get(names: string[], transaction?: PayrollTransaction, mask?: string[]) {
    const response = await this.call<{ found?: WireDocument; missing?: string }[]>("batchGet", {
      documents: names,
      ...(mask && { mask: { fieldPaths: mask } }),
    });
    return new Map(response.flatMap(({ found, missing }) => {
      if (found) {
        transaction?.recordDocument(found);
        return [[found.name, unpackDocument(found)]];
      }
      if (missing) transaction?.record(missing, null);
      return [];
    }));
  }

  async query(collection: string, options: {
    filters?: Filter[];
    order?: string;
    limit?: number;
    select?: string[];
    transaction?: PayrollTransaction;
  }) {
    const { filters, order, limit, select, transaction } = options;
    const where = filters?.length === 1 ? filters[0]
      : filters?.length ? { compositeFilter: { op: "AND", filters } } : undefined;
    const response = await this.call<{ document?: WireDocument }[]>("runQuery", {
      structuredQuery: {
        from: [{ collectionId: this.collection(collection) }],
        ...(where && { where }),
        ...(order && { orderBy: [{ field: { fieldPath: order }, direction: "ASCENDING" }] }),
        ...(limit && { limit }),
        ...(select && { select: { fields: select.map((fieldPath) => ({ fieldPath })) } }),
      },
    });
    return response.flatMap(({ document }) => {
      if (!document) return [];
      transaction?.recordDocument(document);
      return [unpackDocument(document)];
    });
  }

  write(name: string, data: object, merge = false): Write {
    return {
      update: { name, fields: packFields(data) },
      ...(merge && { updateMask: { fieldPaths: Object.keys(data) } }),
    };
  }

  create(name: string, data: object): Write {
    return { ...this.write(name, data), currentDocument: { exists: false } };
  }

  async transact<T>(
    operation: (transaction: PayrollTransaction) => Promise<{ result: T; writes?: Write[] }>,
  ): Promise<T> {
    // Firebase client credentials support an atomic Commit with document versions,
    // but are denied by the explicit BeginTransaction endpoint.
    for (let attempt = 0; ; attempt++) {
      const transaction = new PayrollTransaction();
      try {
        const { result, writes } = await operation(transaction);
        if (writes?.length) await this.call("commit", { writes: transaction.commitWrites(writes) });
        return result;
      } catch (error) {
        if (attempt >= 4 || !(error instanceof PayrollFirestoreError)
          || !["ABORTED", "FAILED_PRECONDITION", "ALREADY_EXISTS"].includes(error.code ?? "")) throw error;
        const delay = 150 * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delay + Math.random() * delay));
      }
    }
  }
}

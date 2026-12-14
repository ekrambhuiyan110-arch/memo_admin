import { auth, firebaseConfig } from '../lib/firebase';

export interface RestIncrementField {
  fieldPath: string;
  by: number;
}

export interface RestArrayUnionField {
  fieldPath: string;
  elements: unknown[];
}

export interface RestWriteSpec {
  docPath: string;
  fields?: Record<string, unknown>;
  merge?: boolean;
  mergeFields?: string[];
  serverTimestampFields?: string[];
  incrementFields?: RestIncrementField[];
  arrayUnionFields?: RestArrayUnionField[];
  deleteDoc?: boolean;
}

type FirestoreRestValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields: Record<string, FirestoreRestValue> } };

function encodeFirestoreValue(value: unknown): FirestoreRestValue | undefined {
  if (value === undefined) return undefined;
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { doubleValue: 0 };
    if (Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
      return { integerValue: String(value) };
    }
    return { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) {
    const values: FirestoreRestValue[] = [];
    for (const item of value) {
      const encoded = encodeFirestoreValue(item);
      if (encoded !== undefined) {
        values.push(encoded);
      }
    }
    return { arrayValue: { values } };
  }
  if (typeof value === 'object') {
    if ('_methodName' in value) {
      return undefined;
    }
    const maybeTs = value as { toDate?: () => Date };
    if (typeof maybeTs.toDate === 'function') {
      return { timestampValue: maybeTs.toDate().toISOString() };
    }
    const fields = encodeFirestoreFields(value as Record<string, unknown>);
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function encodeFirestoreFields(
  obj: Record<string, unknown>
): Record<string, FirestoreRestValue> {
  const out: Record<string, FirestoreRestValue> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue;
    const encoded = encodeFirestoreValue(val);
    if (encoded !== undefined) {
      out[key] = encoded;
    }
  }
  return out;
}

function decodeFirestoreRestValue(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  const v = raw as Record<string, unknown>;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] })?.values;
    return Array.isArray(arr) ? arr.map(decodeFirestoreRestValue) : [];
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, child] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(child);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreRestFields(
  fields: Record<string, unknown> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreRestValue(v);
  }
  return out;
}

function buildDocumentName(docPath: string): string {
  const clean = docPath
    .split('/')
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `projects/${firebaseConfig.projectId}/databases/(default)/documents/${clean}`;
}

async function getAdminIdToken(): Promise<string> {
  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('You must be signed in to save changes.');
  }
  return currentUser.getIdToken();
}

function buildRestWritePayload(spec: RestWriteSpec): Record<string, unknown> {
  const docName = buildDocumentName(spec.docPath);
  if (spec.deleteDoc) {
    return { delete: docName };
  }

  const encodedFields = spec.fields ? encodeFirestoreFields(spec.fields) : {};
  const fieldTransforms: Record<string, unknown>[] = [];

  if (spec.serverTimestampFields) {
    for (const fieldPath of spec.serverTimestampFields) {
      fieldTransforms.push({
        fieldPath,
        setToServerValue: 'REQUEST_TIME',
      });
    }
  }

  if (spec.incrementFields) {
    for (const inc of spec.incrementFields) {
      const incrementVal =
        Number.isInteger(inc.by) && Math.abs(inc.by) <= Number.MAX_SAFE_INTEGER
          ? { integerValue: String(inc.by) }
          : { doubleValue: inc.by };
      fieldTransforms.push({
        fieldPath: inc.fieldPath,
        increment: incrementVal,
      });
    }
  }

  if (spec.arrayUnionFields) {
    for (const au of spec.arrayUnionFields) {
      const values = au.elements
        .map((el) => encodeFirestoreValue(el))
        .filter((v): v is FirestoreRestValue => v !== undefined);
      if (values.length > 0) {
        fieldTransforms.push({
          fieldPath: au.fieldPath,
          appendMissingElements: { values },
        });
      }
    }
  }

  const hasFields = Object.keys(encodedFields).length > 0;
  if (!hasFields && spec.merge && fieldTransforms.length > 0) {
    return {
      transform: {
        document: docName,
        fieldTransforms,
      },
    };
  }

  const writeObj: Record<string, unknown> = {
    update: {
      name: docName,
      fields: encodedFields,
    },
  };

  if (spec.merge) {
    const fieldPaths = spec.mergeFields ?? Object.keys(encodedFields);
    writeObj.updateMask = { fieldPaths };
  }

  if (fieldTransforms.length > 0) {
    writeObj.updateTransforms = fieldTransforms;
  }

  return writeObj;
}

export async function commitWritesViaRest(
  writes: RestWriteSpec[],
  timeoutMs = 12000
): Promise<void> {
  if (writes.length === 0) return;
  const idToken = await getAdminIdToken();
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents:commit`;

  for (let i = 0; i < writes.length; i += 400) {
    const chunk = writes.slice(i, i + 400);
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          writes: chunk.map(buildRestWritePayload),
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let message = `Firestore REST write failed (HTTP ${res.status})`;
        try {
          const json = (await res.json()) as {
            error?: { message?: string; status?: string };
          };
          const rawMsg = json?.error?.message ?? '';
          const status = json?.error?.status ?? '';
          if (status === 'PERMISSION_DENIED') {
            message = `Missing or insufficient permissions.`;
          } else if (
            res.status === 429 ||
            status === 'RESOURCE_EXHAUSTED' ||
            rawMsg.toLowerCase().includes('quota exceeded')
          ) {
            message =
              'Firebase daily Firestore quota exceeded (Spark plan: 20,000 writes/day). Wait for the daily reset at midnight PT or upgrade to Firebase Blaze in Firebase Console → Usage & Billing.';
          } else if (rawMsg) {
            message = rawMsg;
          }
        } catch {
          // ignore JSON parse failure
        }
        throw new Error(message);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(
          `Firestore save timed out after ${Math.round(timeoutMs / 1000)}s. Please check your internet connection and try again.`
        );
      }
      throw err;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }
}

export async function getDocViaRest(
  docPath: string,
  timeoutMs = 8000
): Promise<Record<string, unknown> | null> {
  const idToken = await getAdminIdToken();
  const docName = buildDocumentName(docPath);
  const url = `https://firestore.googleapis.com/v1/${docName}`;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: controller.signal,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`Firestore read failed (HTTP ${res.status})`);
    }
    const json = (await res.json()) as { fields?: Record<string, unknown> };
    return decodeFirestoreRestFields(json.fields);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export const UNEXPECTED_LIST_RESPONSE = "The server returned an unexpected response.";

export function readArrayResponse<T = unknown>(value: unknown): T[] {
  if (!Array.isArray(value)) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return value as T[];
}

export function readNamedArray<T = unknown>(payload: unknown, key: string): T[] {
  if (!payload || typeof payload !== "object") {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return readArrayResponse<T>((payload as Record<string, unknown>)[key]);
}

export function readRecordArray<T = Record<string, unknown>>(value: unknown): T[] {
  const rows = readArrayResponse<unknown>(value);
  if (rows.some((row) => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return rows as T[];
}

export function readNamedRecordArray<T = Record<string, unknown>>(payload: unknown, key: string): T[] {
  if (!payload || typeof payload !== "object") {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return readRecordArray<T>((payload as Record<string, unknown>)[key]);
}

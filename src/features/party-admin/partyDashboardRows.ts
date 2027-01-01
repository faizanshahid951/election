import { readNamedRecordArray, UNEXPECTED_LIST_RESPONSE } from "../../shared/api/readArrayResponse";

export function readDashboardRows<T extends { contestId?: unknown }>(payload: unknown): T[] {
  const rows = readNamedRecordArray<T>(payload, "rows");
  if (rows.some((row) => typeof row.contestId !== "string" || row.contestId.length === 0)) {
    throw new Error(UNEXPECTED_LIST_RESPONSE);
  }
  return rows;
}

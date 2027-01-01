import type { StationContestOption } from "./stationFormOptions";

export const numericStationFields = ["latitude", "longitude", "registeredVoters"];

type StationCapacity = { id: string; registeredVoters: number };

export function stationEditData(input: FormData) {
  return Object.fromEntries(
    [...input.entries()]
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, numericStationFields.includes(k) ? Number(v) : String(v).trim()]),
  );
}

export function stationCapacityProblem(
  data: Record<string, string | number>,
  station: StationCapacity | null,
  stations: StationCapacity[],
  context: StationContestOption,
) {
  const typed = data.registeredVoters;
  const next = typeof typed === "number" ? typed : station ? station.registeredVoters : 0;
  const others = stations.reduce((total, row) => total + (row.id === station?.id ? 0 : row.registeredVoters || 0), 0);
  const sum = others + next;
  const cap = context.constituency.registeredVoters || 0;
  if (sum > cap)
    return `Polling station registered voters (${sum}) cannot exceed this constituency's registered voters (${cap}).`;
  return null;
}

export function stationCapacityProblemFor(
  data: Record<string, string | number>,
  station: StationCapacity | null,
  stations: StationCapacity[],
  context: StationContestOption,
  language: "EN" | "UR" = "EN",
) {
  const problem = stationCapacityProblem(data, station, stations, context);
  if (!problem || language !== "UR") return problem;
  const typed = data.registeredVoters;
  const next = typeof typed === "number" ? typed : station ? station.registeredVoters : 0;
  const others = stations.reduce((total, row) => total + (row.id === station?.id ? 0 : row.registeredVoters || 0), 0);
  const sum = others + next;
  const cap = context.constituency.registeredVoters || 0;
  return `پولنگ اسٹیشن کے رجسٹرڈ ووٹر (${sum}) اس حلقے کے رجسٹرڈ ووٹرز (${cap}) سے زیادہ نہیں ہو سکتے۔`;
}

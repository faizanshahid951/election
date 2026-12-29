import { stationSort } from "../results/stationTiles";

export type ConstituencyGroupRow = {
  contestId: string;
  code: string;
  electionTypeId: string;
  electionTypeName: string;
  province: string;
};

export type AssemblySection<T> = {
  kind: "assembly";
  id: string;
  heading: string;
  rows: T[];
};

export type ProvinceSection<T> = {
  id: string;
  heading: string;
  rows: T[];
};

export type ProvincialSection<T> = {
  kind: "provincial";
  id: string;
  heading: string;
  provinces: ProvinceSection<T>[];
};

const PROVINCE_ORDER = [
  { id: "punjab", prefix: "PP", name: "Punjab Assembly" },
  { id: "sindh", prefix: "PS", name: "Sindh Assembly" },
  { id: "kp", prefix: "PK", name: "Khyber Pakhtunkhwa Assembly" },
  { id: "balochistan", prefix: "PB", name: "Balochistan Assembly" },
] as const;

function codePrefix(code: string) {
  return (code.match(/^[A-Za-z]+/) || [""])[0].toUpperCase();
}

function assemblyHeading(typeName: string, codes: string[]) {
  const prefixes = [...new Set(codes.map(codePrefix).filter(Boolean))];
  if (prefixes.length === 1) return `${prefixes[0]} — ${typeName}`;
  return typeName;
}

export function canonicalProvince(value: string) {
  const text = value.trim().toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (!text) return null;
  if (text === "punjab") return "punjab";
  if (text === "sindh") return "sindh";
  if (text === "kp" || text === "kpk" || text.includes("khyber") || text.includes("pakhtunkhwa")) return "kp";
  if (text.startsWith("baloch") || text.startsWith("baluch")) return "balochistan";
  return null;
}

function isNationalAssembly(name: string) {
  return /\bnational\b/i.test(name);
}

function isProvincialAssembly(name: string) {
  return /\bprovincial\b/i.test(name);
}

function byCode<T extends ConstituencyGroupRow>(rows: T[]) {
  return [...rows].sort((left, right) => stationSort(left.code, right.code) || left.contestId.localeCompare(right.contestId));
}

export function assemblyLabel(typeName: string, province: string) {
  const type = typeName.trim().toLowerCase();
  if (type.includes("national")) return "National Assembly";
  if (type.includes("provincial")) {
    const provinceId = canonicalProvince(province);
    if (provinceId === "punjab") return "Punjab Assembly";
    if (provinceId === "sindh") return "Sindh Assembly";
    if (provinceId === "kp") return "Khyber Pakhtunkhwa Assembly";
    if (provinceId === "balochistan") return "Balochistan Assembly";
    return "Provincial Assembly";
  }
  return typeName.trim() || "Assembly";
}

export function constituencySections<T extends ConstituencyGroupRow>(rows: T[], provincialHeading = "Provincial Assemblies") {
  const national = new Map<string, T[]>();
  const other = new Map<string, T[]>();
  const provincial = new Map<string, T[]>();
  const unmatched = new Map<string, T[]>();

  for (const row of rows) {
    if (isNationalAssembly(row.electionTypeName)) {
      const list = national.get(row.electionTypeId) || [];
      list.push(row);
      national.set(row.electionTypeId, list);
      continue;
    }
    if (isProvincialAssembly(row.electionTypeName)) {
      const provinceId = canonicalProvince(row.province);
      if (!provinceId) {
        const label = row.province.trim() || "Province not recorded";
        const list = unmatched.get(label) || [];
        list.push(row);
        unmatched.set(label, list);
        continue;
      }
      const list = provincial.get(provinceId) || [];
      list.push(row);
      provincial.set(provinceId, list);
      continue;
    }
    const list = other.get(row.electionTypeId) || [];
    list.push(row);
    other.set(row.electionTypeId, list);
  }

  const nationalSections: AssemblySection<T>[] = [...national.entries()].map(([id, list]) => {
    const ordered = byCode(list);
    return {
      kind: "assembly" as const,
      id,
      heading: assemblyHeading(ordered[0]?.electionTypeName || "National Assembly", ordered.map((row) => row.code)),
      rows: ordered,
    };
  }).sort((left, right) => left.heading.localeCompare(right.heading));

  const provinces: ProvinceSection<T>[] = PROVINCE_ORDER.flatMap((item) => {
    const list = provincial.get(item.id);
    if (!list?.length) return [];
    return [{ id: item.id, heading: `${item.prefix} — ${item.name}`, rows: byCode(list) }];
  });
  for (const [label, list] of [...unmatched.entries()].sort((left, right) => left[0].localeCompare(right[0]))) {
    provinces.push({ id: `other:${label}`, heading: label, rows: byCode(list) });
  }

  const otherSections: AssemblySection<T>[] = [...other.entries()].map(([id, list]) => {
    const ordered = byCode(list);
    return {
      kind: "assembly" as const,
      id,
      heading: assemblyHeading(ordered[0]?.electionTypeName || "Assembly", ordered.map((row) => row.code)),
      rows: ordered,
    };
  }).sort((left, right) => left.heading.localeCompare(right.heading));

  const sections: Array<AssemblySection<T> | ProvincialSection<T>> = [...nationalSections];
  if (provinces.length) {
    sections.push({ kind: "provincial", id: "provincial-assemblies", heading: provincialHeading, provinces });
  }
  sections.push(...otherSections);
  return sections;
}

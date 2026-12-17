const PREFIXES: { prefix: string; family: "national" | "provincial" | "gilgit" | "ajk"; province?: string }[] = [
  { prefix: "GBLA", family: "gilgit", province: "Gilgit-Baltistan" },
  { prefix: "GBA", family: "gilgit", province: "Gilgit-Baltistan" },
  { prefix: "GB", family: "gilgit", province: "Gilgit-Baltistan" },
  { prefix: "NA", family: "national" },
  { prefix: "PP", family: "provincial", province: "Punjab" },
  { prefix: "PS", family: "provincial", province: "Sindh" },
  { prefix: "PK", family: "provincial", province: "Khyber Pakhtunkhwa" },
  { prefix: "PB", family: "provincial", province: "Balochistan" },
  { prefix: "LA", family: "ajk", province: "AJK" },
];

export function canonicalProvince(value: string) {
  const compact = value.trim().toLowerCase().replace(/[^a-z]/g, "");
  const aliases: Record<string, string> = {
    punjab: "Punjab",
    sindh: "Sindh",
    khyberpakhtunkhwa: "Khyber Pakhtunkhwa",
    kp: "Khyber Pakhtunkhwa",
    kpk: "Khyber Pakhtunkhwa",
    balochistan: "Balochistan",
    islamabad: "Islamabad",
    islamabadcapitalterritory: "Islamabad",
    ict: "Islamabad",
    gilgitbaltistan: "Gilgit-Baltistan",
    gb: "Gilgit-Baltistan",
    ajk: "AJK",
    azadjammuandkashmir: "AJK",
    azadkashmir: "AJK",
  };
  return aliases[compact] ?? null;
}

export function assemblyFamily(assembly: string) {
  const value = assembly.trim().toLowerCase();
  if (!value) return null;
  if (value.includes("local")) return "local";
  if (value.includes("gilgit")) return "gilgit";
  if (value.includes("ajk") || value.includes("azad")) return "ajk";
  if (value.includes("national") || value === "na") return "national";
  if (value.includes("provincial") || value === "pa") return "provincial";
  return null;
}

export function normalizeConstituencyCode(code: string) {
  return code.trim().toUpperCase();
}

function codePrefix(code: string) {
  const normalized = normalizeConstituencyCode(code);
  return PREFIXES.find((rule) => normalized.startsWith(`${rule.prefix}-`) || new RegExp(`^${rule.prefix}\\d`).test(normalized)) || null;
}

export function constituencyPrefixProblem(code: string, province: string, assembly: string) {
  const family = assemblyFamily(assembly);
  const rule = codePrefix(code);
  const canonical = canonicalProvince(province);
  if (!canonical) return "Province must be Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan, or AJK.";
  if (!family) return `Assembly ${assembly} is not a recognized National, Provincial, Local, Gilgit-Baltistan, or AJK assembly.`;
  if (family === "local") {
    if (rule) return `${rule.prefix} constituencies do not belong to a Local Government election.`;
    return null;
  }
  if (!rule) return `${code.trim().toUpperCase()} does not use an assembly prefix that matches ${assembly}.`;
  if (rule.family !== family) {
    const expected = rule.family === "national" ? "National Assembly" : rule.family === "provincial" ? "Provincial Assembly" : rule.family === "gilgit" ? "Gilgit-Baltistan Assembly" : "AJK Legislative Assembly";
    return `${rule.prefix} constituencies belong to the ${expected}.`;
  }
  if (rule.province && canonical !== rule.province) return `${rule.prefix} constituencies belong to ${rule.province}.`;
  return null;
}

export function constituencyVoterProblem(
  registeredVoters: number,
  male?: number | null,
  female?: number | null,
) {
  if (!Number.isInteger(registeredVoters) || registeredVoters < 1) {
    return "Registered voters must be a positive whole number.";
  }
  for (const [label, value] of [
    ["Male registered voters", male],
    ["Female registered voters", female],
  ] as const) {
    if (value === undefined || value === null) continue;
    if (!Number.isInteger(value) || value < 0) return `${label} must be a whole number of zero or more.`;
  }
  if (male != null && female != null && male + female !== registeredVoters) {
    return "Male and female registered voters must add up to the total registered voters.";
  }
  return null;
}

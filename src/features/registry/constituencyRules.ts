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

function canonicalProvince(value: string) {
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

function assemblyFamily(assembly: string) {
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

export function constituencyPrefixProblem(code: string, province: string, assembly: string, language: "EN" | "UR" = "EN") {
  const family = assemblyFamily(assembly);
  const rule = codePrefix(code);
  const canonical = canonicalProvince(province);
  const ur = language === "UR";
  if (!canonical) return ur
    ? "صوبہ پنجاب، سندھ، خیبر پختونخوا، بلوچستان، اسلام آباد، گلگت بلتستان یا آزاد جموں و کشمیر ہونا چاہیے۔"
    : "Province must be Punjab, Sindh, Khyber Pakhtunkhwa, Balochistan, Islamabad, Gilgit-Baltistan, or AJK.";
  if (!family) return ur
    ? `اسمبلی ${assembly} تسلیم شدہ قومی، صوبائی، مقامی، گلگت بلتستان یا آزاد جموں و کشمیر اسمبلی نہیں۔`
    : `Assembly ${assembly} is not a recognized National, Provincial, Local, Gilgit-Baltistan, or AJK assembly.`;
  if (family === "local") {
    if (rule) return ur
      ? `${rule.prefix} حلقے مقامی حکومت کے الیکشن سے تعلق نہیں رکھتے۔`
      : `${rule.prefix} constituencies do not belong to a Local Government election.`;
    return null;
  }
  if (!rule) return ur
    ? `${code.trim().toUpperCase()} کا اسمبلی سابقہ ${assembly} سے میل نہیں کھاتا۔`
    : `${code.trim().toUpperCase()} does not use an assembly prefix that matches ${assembly}.`;
  if (rule.family !== family) {
    const expected = rule.family === "national" ? (ur ? "قومی اسمبلی" : "National Assembly") : rule.family === "provincial" ? (ur ? "صوبائی اسمبلی" : "Provincial Assembly") : rule.family === "gilgit" ? (ur ? "گلگت بلتستان اسمبلی" : "Gilgit-Baltistan Assembly") : (ur ? "آزاد جموں و کشمیر قانون ساز اسمبلی" : "AJK Legislative Assembly");
    return ur ? `${rule.prefix} حلقے ${expected} سے تعلق رکھتے ہیں۔` : `${rule.prefix} constituencies belong to the ${expected}.`;
  }
  if (rule.province && canonical !== rule.province) return ur
    ? `${rule.prefix} حلقے ${rule.province} سے تعلق رکھتے ہیں۔`
    : `${rule.prefix} constituencies belong to ${rule.province}.`;
  return null;
}

export function optionalVoterCount(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

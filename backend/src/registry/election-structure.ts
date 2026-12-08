export const CATEGORIES = [
  { code: "GE", name: "General Election" },
  { code: "BE", name: "By-Election" },
  { code: "LGE", name: "Local Government Election" },
] as const;

export const ASSEMBLIES = [
  { code: "NA", name: "National Assembly" },
  { code: "PA", name: "Provincial Assembly" },
  { code: "LG", name: "Local Government" },
  { code: "GB", name: "Gilgit-Baltistan Assembly" },
  { code: "AJK", name: "AJK Legislative Assembly" },
] as const;

const LEGACY_CATEGORY_NAMES: Record<string, string> = {
  "general election": "GE",
  "by-election": "BE",
  "by-election (zimni intikhab)": "BE",
  "local government election": "LGE",
};

export function categoryCodeOf(row: { code?: string | null; name?: string | null }) {
  const code = (row.code || "").trim().toUpperCase();
  if (CATEGORIES.some((item) => item.code === code)) return code;
  return LEGACY_CATEGORY_NAMES[(row.name || "").trim().toLowerCase()] || null;
}

export function assemblyCodeOf(row: { code?: string | null; name?: string | null }) {
  const code = (row.code || "").trim().toUpperCase();
  if (ASSEMBLIES.some((item) => item.code === code)) return code;
  const name = (row.name || "").trim().toLowerCase();
  return ASSEMBLIES.find((item) => item.name.toLowerCase() === name)?.code || null;
}

export function assemblyFromCell(value: string) {
  return assemblyCodeOf({ code: value, name: value });
}

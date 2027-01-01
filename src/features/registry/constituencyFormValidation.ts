import { constituencyPrefixProblem, optionalVoterCount } from "./constituencyRules";
import type { Language } from "../../shared/language/language";
import { registryText } from "./registryLabels";

type AssemblyChoice = { code?: string | null; name: string };

type ConstituencyFields = {
  electionTypeId: string;
  code: string;
  seatName: string;
  province: string;
  district: string;
  registeredVoters: string;
  maleRegisteredVoters: string;
  femaleRegisteredVoters: string;
};

function checkRequiredFields(problems: Record<string, string>, fields: ConstituencyFields, language: Language) {
  const text = registryText(language);
  if (!fields.code.trim()) problems.code = text.codeRequiredSeat;
  if (!fields.seatName.trim()) problems.name = text.nameRequiredSeat;
  if (!fields.province) problems.province = text.provinceRequired;
  if (!fields.district.trim()) problems.district = text.districtRequired;
}

function checkVoterCounts(problems: Record<string, string>, fields: ConstituencyFields, language: Language) {
  const text = registryText(language);
  const voters = fields.registeredVoters.trim();
  if (!/^[1-9]\d*$/.test(voters)) problems.registeredVoters = text.votersPositive;
  const maleCount = optionalVoterCount(fields.maleRegisteredVoters);
  const femaleCount = optionalVoterCount(fields.femaleRegisteredVoters);
  if (fields.maleRegisteredVoters.trim() && maleCount === undefined) problems.maleRegisteredVoters = text.maleWhole;
  if (fields.femaleRegisteredVoters.trim() && femaleCount === undefined) problems.femaleRegisteredVoters = text.femaleWhole;
  if (!problems.registeredVoters && maleCount != null && femaleCount != null && maleCount + femaleCount !== Number(voters)) {
    problems.registeredVoters = text.votersSum;
  }
  return { maleCount, femaleCount };
}

function checkPrefix(problems: Record<string, string>, fields: ConstituencyFields, typeName: string, language: Language) {
  if (!problems.code && !problems.province && typeName) {
    const prefix = constituencyPrefixProblem(fields.code, fields.province, typeName, language);
    if (prefix) problems.code = prefix;
  }
}

export function validateNewConstituency(
  fields: ConstituencyFields & { electionId: string },
  types: AssemblyChoice[],
  language: Language = "EN",
) {
  const text = registryText(language);
  const { electionId, electionTypeId } = fields;
  const problems: Record<string, string> = {};
  if (!electionId) problems.electionId = text.electionRequired;
  else if (!types.length) problems.electionId = text.noElectionAssemblies;
  if (!electionTypeId) problems.electionTypeId = text.assemblyRequired;
  else if (!types.some((type) => type.code === electionTypeId)) problems.electionTypeId = text.chooseAssembly;
  checkRequiredFields(problems, fields, language);
  const { maleCount, femaleCount } = checkVoterCounts(problems, fields, language);
  const typeName = types.find((type) => type.code === electionTypeId)?.name || "";
  if (!problems.electionTypeId) checkPrefix(problems, fields, typeName, language);
  return { problems, maleCount, femaleCount };
}

export function validateConstituencyUpdate(
  fields: ConstituencyFields,
  types: AssemblyChoice[],
  current: { assemblyBody?: { name: string } | null; electionType?: { name: string } | null },
  language: Language = "EN",
) {
  const text = registryText(language);
  const { electionTypeId } = fields;
  const problems: Record<string, string> = {};
  checkRequiredFields(problems, fields, language);
  if (!electionTypeId && current.assemblyBody) problems.electionTypeId = text.assemblyRequired;
  else if (electionTypeId && !types.some((type) => type.code === electionTypeId)) problems.electionTypeId = text.chooseAssembly;
  const { maleCount, femaleCount } = checkVoterCounts(problems, fields, language);
  const typeName = types.find((type) => type.code === electionTypeId)?.name || current.assemblyBody?.name || current.electionType?.name || "";
  checkPrefix(problems, fields, typeName, language);
  return { problems, maleCount, femaleCount };
}

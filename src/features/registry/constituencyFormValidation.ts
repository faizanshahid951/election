import { constituencyPrefixProblem, optionalVoterCount } from "../../constituencyRules";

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

function checkRequiredFields(problems: Record<string, string>, fields: ConstituencyFields) {
  if (!fields.code.trim()) problems.code = "Constituency code is required.";
  if (!fields.seatName.trim()) problems.name = "Constituency name is required.";
  if (!fields.province) problems.province = "Province is required.";
  if (!fields.district.trim()) problems.district = "District is required.";
}

function checkVoterCounts(problems: Record<string, string>, fields: ConstituencyFields) {
  const voters = fields.registeredVoters.trim();
  if (!/^[1-9]\d*$/.test(voters)) problems.registeredVoters = "Registered voters must be a positive whole number.";
  const maleCount = optionalVoterCount(fields.maleRegisteredVoters);
  const femaleCount = optionalVoterCount(fields.femaleRegisteredVoters);
  if (fields.maleRegisteredVoters.trim() && maleCount === undefined) problems.maleRegisteredVoters = "Male registered voters must be a whole number of zero or more.";
  if (fields.femaleRegisteredVoters.trim() && femaleCount === undefined) problems.femaleRegisteredVoters = "Female registered voters must be a whole number of zero or more.";
  if (!problems.registeredVoters && maleCount != null && femaleCount != null && maleCount + femaleCount !== Number(voters)) {
    problems.registeredVoters = "Male and female registered voters must add up to the total registered voters.";
  }
  return { maleCount, femaleCount };
}

function checkPrefix(problems: Record<string, string>, fields: ConstituencyFields, typeName: string) {
  if (!problems.code && !problems.province && typeName) {
    const prefix = constituencyPrefixProblem(fields.code, fields.province, typeName);
    if (prefix) problems.code = prefix;
  }
}

export function validateNewConstituency(
  fields: ConstituencyFields & { electionId: string },
  types: AssemblyChoice[],
) {
  const { electionId, electionTypeId } = fields;
  const problems: Record<string, string> = {};
  if (!electionId) problems.electionId = "Election is required.";
  else if (!types.length) problems.electionId = "This election has no assemblies.";
  if (!electionTypeId) problems.electionTypeId = "Assembly is required.";
  else if (!types.some((type) => type.code === electionTypeId)) problems.electionTypeId = "Choose an assembly selected for this election.";
  checkRequiredFields(problems, fields);
  const { maleCount, femaleCount } = checkVoterCounts(problems, fields);
  const typeName = types.find((type) => type.code === electionTypeId)?.name || "";
  if (!problems.electionTypeId) checkPrefix(problems, fields, typeName);
  return { problems, maleCount, femaleCount };
}

export function validateConstituencyUpdate(
  fields: ConstituencyFields,
  types: AssemblyChoice[],
  current: { assemblyBody?: { name: string } | null; electionType?: { name: string } | null },
) {
  const { electionTypeId } = fields;
  const problems: Record<string, string> = {};
  checkRequiredFields(problems, fields);
  if (!electionTypeId && current.assemblyBody) problems.electionTypeId = "Assembly is required.";
  else if (electionTypeId && !types.some((type) => type.code === electionTypeId)) problems.electionTypeId = "Choose an assembly selected for this election.";
  const { maleCount, femaleCount } = checkVoterCounts(problems, fields);
  const typeName = types.find((type) => type.code === electionTypeId)?.name || current.assemblyBody?.name || current.electionType?.name || "";
  checkPrefix(problems, fields, typeName);
  return { problems, maleCount, femaleCount };
}

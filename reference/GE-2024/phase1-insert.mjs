import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const ref = path.join(root, "reference/GE-2024");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient } = require("@prisma/client");
const rules = await import(pathToFileURL(path.join(backend, "src/registry/constituency-rules.ts")).href);
const { constituencyPrefixProblem, constituencyVoterProblem, canonicalProvince } = rules;

const DISTRICTS = {
  "NA-13": "Battagram",
  "PK-10": "Swat",
  "NA-192": "Kashmore",
  "NA-100": "Faisalabad",
  "NA-103": "Faisalabad",
  "NA-102": "Faisalabad",
  "PP-1": "Attock",
  "PP-2": "Attock",
  "NA-190": "Jacobabad",
  "NA-191": "Jacobabad",
  "PS-01": "Jacobabad",
  "PS-02": "Jacobabad",
  "NA-3": "Swat",
  "PK-2": "Chitral",
  "PK-3": "Swat",
  "NA-262": "Quetta",
  "NA-263": "Quetta",
  "PB-8": "Sibi",
  "PB-47": "Pishin",
  "PB-3": "Killa Saifullah",
};

const DESCRIPTION =
  "Limited-scope local simulation of General Election 2024 for election management practice. It covers 20 constituencies and 10 polling stations in each. Registered voter figures are the simulation scope of those selected stations, not official full-constituency totals. This record is not an official election result.";

function parseCsv(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((item) => item.some((value) => value !== ""));
  return body.map((values) => Object.fromEntries(header.map((key, index) => [key, values[index] ?? ""])));
}

function integer(value, label, errors, code) {
  if (!/^\d+$/.test(value)) errors.push(`${code}: ${label} is not a whole number (${value}).`);
  return Number(value);
}

const errors = [];
const seats = parseCsv(path.join(ref, "GE-2024-Constituencies.csv"));
const stations = parseCsv(path.join(ref, "GE-2024-Polling-Stations.csv"));
const formRoot = path.join(ref, "form-28");
const pdfs = new Map();
for (const dir of fs.readdirSync(formRoot, { recursive: true, withFileTypes: true })) {
  if (dir.isFile() && dir.name.toLowerCase().endsWith(".pdf")) {
    pdfs.set(dir.name, path.join(dir.parentPath || dir.path, dir.name));
  }
}

if (seats.length !== 20) errors.push(`Expected 20 constituencies, found ${seats.length}.`);
if (stations.length !== 200) errors.push(`Expected 200 polling stations, found ${stations.length}.`);

const byCode = new Map();
const provinceAssembly = new Map();
for (const seat of seats) {
  const code = seat.constituency_code.trim().toUpperCase();
  if (byCode.has(code)) errors.push(`${code} is repeated.`);
  byCode.set(code, seat);
  if (seat.election_code !== "GE-2024") errors.push(`${code} is not tagged GE-2024.`);
  if (seat.status !== "verified") errors.push(`${code} is not verified.`);
  if (!DISTRICTS[code]) errors.push(`${code} has no district.`);
  const province = canonicalProvince(seat.province);
  if (!province) errors.push(`${code} province ${seat.province} is not recognized.`);
  const assembly = seat.assembly === "National Assembly" ? "NA" : seat.assembly === "Provincial Assembly" ? "PA" : "";
  if (!assembly) errors.push(`${code} assembly ${seat.assembly} is not NA or PA.`);
  const male = integer(seat.simulation_male_voters, "male voters", errors, code);
  const female = integer(seat.simulation_female_voters, "female voters", errors, code);
  const total = integer(seat.simulation_registered_voters, "registered voters", errors, code);
  const voterProblem = constituencyVoterProblem(total, male, female);
  if (voterProblem) errors.push(`${code}: ${voterProblem}`);
  const prefixProblem = constituencyPrefixProblem(code, province || seat.province, seat.assembly);
  if (prefixProblem) errors.push(`${code}: ${prefixProblem}`);
  if (seat.verified_station_count !== "10") errors.push(`${code} verified_station_count is ${seat.verified_station_count}.`);
  if (!pdfs.has(seat.form28_filename)) errors.push(`${code} source file is missing: ${seat.form28_filename}`);
  const key = `${province}|${assembly}`;
  provinceAssembly.set(key, (provinceAssembly.get(key) || 0) + 1);
  seat._code = code;
  seat._province = province;
  seat._assembly = assembly;
  seat._male = male;
  seat._female = female;
  seat._total = total;
}

const expectedMix = [
  ["Punjab", "NA", 3],
  ["Punjab", "PA", 2],
  ["Sindh", "NA", 3],
  ["Sindh", "PA", 2],
  ["Khyber Pakhtunkhwa", "NA", 2],
  ["Khyber Pakhtunkhwa", "PA", 3],
  ["Balochistan", "NA", 2],
  ["Balochistan", "PA", 3],
];
for (const [province, assembly, count] of expectedMix) {
  const found = provinceAssembly.get(`${province}|${assembly}`) || 0;
  if (found !== count) errors.push(`${province} ${assembly} has ${found} constituencies, expected ${count}.`);
}

const stationsByCode = new Map();
for (const station of stations) {
  const code = station.constituency_code.trim().toUpperCase();
  const seat = byCode.get(code);
  if (!seat) errors.push(`Station ${station.station_number} belongs to unknown constituency ${code}.`);
  const list = stationsByCode.get(code) || [];
  list.push(station);
  stationsByCode.set(code, list);
  const male = integer(station.male_registered_voters, "station male voters", errors, `${code} station ${station.station_number}`);
  const female = integer(station.female_registered_voters, "station female voters", errors, `${code} station ${station.station_number}`);
  const total = integer(station.total_registered_voters, "station total voters", errors, `${code} station ${station.station_number}`);
  const voterProblem = constituencyVoterProblem(total, male, female);
  if (voterProblem) errors.push(`${code} station ${station.station_number}: ${voterProblem}`);
  if (!["Male", "Female", "Combined"].includes(station.station_type)) errors.push(`${code} station ${station.station_number} type ${station.station_type} is not Male, Female, or Combined.`);
  if (!station.station_name.trim()) errors.push(`${code} station ${station.station_number} has no name.`);
  if (!/^\d+$/.test(station.source_page)) errors.push(`${code} station ${station.station_number} has no source page.`);
  if (seat && station.source_filename !== seat.form28_filename) errors.push(`${code} station ${station.station_number} source ${station.source_filename} does not match ${seat.form28_filename}.`);
  station._male = male;
  station._female = female;
  station._total = total;
  station._code = code;
}
for (const seat of seats) {
  const list = stationsByCode.get(seat._code) || [];
  if (list.length !== 10) errors.push(`${seat._code} has ${list.length} stations.`);
  const numbers = list.map((station) => station.station_number);
  if (new Set(numbers).size !== numbers.length) errors.push(`${seat._code} has a repeated station number.`);
  const male = list.reduce((sum, station) => sum + station._male, 0);
  const female = list.reduce((sum, station) => sum + station._female, 0);
  const total = list.reduce((sum, station) => sum + station._total, 0);
  if (male !== seat._male || female !== seat._female || total !== seat._total) {
    errors.push(`${seat._code} simulation total ${seat._male}/${seat._female}/${seat._total} does not equal station sum ${male}/${female}/${total}.`);
  }
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const prisma = new PrismaClient();
const partyCodes = ["PTI", "PML-N", "PPP", "TLP", "JUI-F"];

function fingerprint(seat, list) {
  return JSON.stringify({
    name: seat.constituency_name,
    province: seat._province,
    assembly: seat._assembly,
    district: DISTRICTS[seat._code],
    male: seat._male,
    female: seat._female,
    total: seat._total,
    stations: [...list]
      .sort((a, b) => a.station_number.localeCompare(b.station_number, undefined, { numeric: true }))
      .map((station) => [station.station_number, station.station_name, station.station_type, station._male, station._female, station._total]),
  });
}

try {
  const before = {
    users: await prisma.user.count(),
    orgs: await prisma.organization.count(),
    parties: await prisma.organization.findMany({ where: { code: { in: partyCodes } }, select: { id: true, code: true, name: true, updatedAt: true }, orderBy: { code: "asc" } }),
    elections2022: await prisma.election.findMany({
      where: { code: { startsWith: "EL-2022" } },
      select: { id: true, code: true, title: true, status: true, description: true, updatedAt: true },
      orderBy: { code: "asc" },
    }),
    seats2022: await prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } }),
    stations2022: await prisma.pollingStation.count({ where: { constituency: { election: { code: { startsWith: "EL-2022" } } } } }),
    contests2022: await prisma.electionContest.count({ where: { constituency: { election: { code: { startsWith: "EL-2022" } } } } }),
  };
  if (before.parties.length !== 5) throw new Error(`Expected the five simulation parties, found ${before.parties.map((party) => party.code).join(", ")}.`);

  const result = await prisma.$transaction(async (tx) => {
    const election = await tx.election.findUnique({
      where: { code: "GE-2024" },
      include: {
        typeSelections: { include: { electionType: true } },
        assemblySelections: { include: { assemblyBody: true } },
        constituencies: { include: { contests: true, pollingStations: { include: { contestLinks: true } } } },
      },
    });
    if (!election) throw new Error("GE-2024 was not found in election_command_dev.");
    if (election.status !== "SCHEDULED") throw new Error(`GE-2024 status is ${election.status}. Open is stored as SCHEDULED.`);
    const types = Object.fromEntries(election.typeSelections.map((row) => [row.electionType.code, row.electionType]));
    const bodies = Object.fromEntries(election.assemblySelections.map((row) => [row.assemblyBody.code, row.assemblyBody]));
    if (!types.NA || !types.PA || !bodies.NA || !bodies.PA) throw new Error("GE-2024 is not linked to National Assembly and Provincial Assembly.");

    const existing = new Map(election.constituencies.map((seat) => [seat.code, seat]));
    if (existing.size && existing.size !== 20) throw new Error(`GE-2024 already has ${existing.size} constituencies. Insertion stopped.`);
    if (existing.size === 20) {
      for (const seat of seats) {
        const current = existing.get(seat._code);
        if (!current) throw new Error(`Repeat check failed: ${seat._code} is missing.`);
        const currentPrint = JSON.stringify({
          name: current.name,
          province: current.province,
          assembly: current.assemblyBodyId === bodies.NA.id ? "NA" : current.assemblyBodyId === bodies.PA.id ? "PA" : "?",
          district: current.district,
          male: current.maleRegisteredVoters,
          female: current.femaleRegisteredVoters,
          total: current.registeredVoters,
          stations: [...current.pollingStations]
            .sort((a, b) => a.stationNumber.localeCompare(b.stationNumber, undefined, { numeric: true }))
            .map((station) => [station.stationNumber, station.name, station.genderType, station.maleVoters, station.femaleVoters, station.registeredVoters]),
        });
        if (currentPrint !== fingerprint(seat, stationsByCode.get(seat._code))) throw new Error(`Existing ${seat._code} does not match the approved CSV. Insertion stopped.`);
        if (current.contests.length !== 1) throw new Error(`${seat._code} does not have exactly one contest.`);
        if (current.pollingStations.length !== 10) throw new Error(`${seat._code} does not have exactly 10 stations.`);
      }
      await tx.election.update({ where: { id: election.id }, data: { description: DESCRIPTION, status: "SCHEDULED" } });
      return { mode: "already-present", electionId: election.id };
    }

    for (const seat of seats) {
      const created = await tx.constituency.create({
        data: {
          electionId: election.id,
          code: seat._code,
          name: seat.constituency_name.trim(),
          province: seat._province,
          district: DISTRICTS[seat._code],
          registeredVoters: seat._total,
          maleRegisteredVoters: seat._male,
          femaleRegisteredVoters: seat._female,
          electionTypeId: types[seat._assembly].id,
          assemblyBodyId: bodies[seat._assembly].id,
          isSynthetic: election.isSynthetic,
        },
      });
      const contest = await tx.electionContest.create({
        data: { constituencyId: created.id, contestTitle: `${election.title.trim()} - ${seat._code}` },
      });
      for (const station of stationsByCode.get(seat._code)) {
        const pollingStation = await tx.pollingStation.create({
          data: {
            constituencyId: created.id,
            stationNumber: station.station_number,
            name: station.station_name.trim(),
            province: seat._province,
            district: DISTRICTS[seat._code],
            area: station.station_type,
            fullAddress: `${station.station_name.trim()}, ${DISTRICTS[seat._code]}, ${seat._province}`,
            registeredVoters: station._total,
            maleVoters: station._male,
            femaleVoters: station._female,
            genderType: station.station_type,
            totalBooths: 1,
            isSynthetic: election.isSynthetic,
            provenance: "SUPER_ADMIN",
            verificationStatus: "UNVERIFIED",
          },
        });
        await tx.stationContestLink.create({ data: { pollingStationId: pollingStation.id, contestId: contest.id } });
      }
    }
    await tx.election.update({ where: { id: election.id }, data: { description: DESCRIPTION, status: "SCHEDULED" } });
    const check = await tx.constituency.findMany({
      where: { electionId: election.id },
      include: { contests: true, pollingStations: true, electionType: true, assemblyBody: true },
    });
    if (check.length !== 20) throw new Error(`Inserted ${check.length} constituencies.`);
    for (const seat of check) {
      if (seat.contests.length !== 1) throw new Error(`${seat.code} contest count is ${seat.contests.length}.`);
      if (seat.pollingStations.length !== 10) throw new Error(`${seat.code} station count is ${seat.pollingStations.length}.`);
      const male = seat.pollingStations.reduce((sum, station) => sum + station.maleVoters, 0);
      const female = seat.pollingStations.reduce((sum, station) => sum + station.femaleVoters, 0);
      const total = seat.pollingStations.reduce((sum, station) => sum + station.registeredVoters, 0);
      if (male + female !== total || male !== seat.maleRegisteredVoters || female !== seat.femaleRegisteredVoters || total !== seat.registeredVoters) {
        throw new Error(`${seat.code} stored totals do not match its stations.`);
      }
      const expectedType = seat.code.startsWith("NA-") ? "NA" : "PA";
      if (seat.electionType.code !== expectedType || seat.assemblyBody.code !== expectedType) throw new Error(`${seat.code} assembly link is wrong.`);
    }
    return { mode: "inserted", electionId: election.id };
  }, { timeout: 60000 });

  const after = {
    users: await prisma.user.count(),
    orgs: await prisma.organization.count(),
    parties: await prisma.organization.findMany({ where: { code: { in: partyCodes } }, select: { id: true, code: true, name: true, updatedAt: true }, orderBy: { code: "asc" } }),
    elections2022: await prisma.election.findMany({
      where: { code: { startsWith: "EL-2022" } },
      select: { id: true, code: true, title: true, status: true, description: true, updatedAt: true },
      orderBy: { code: "asc" },
    }),
    seats2022: await prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } }),
    stations2022: await prisma.pollingStation.count({ where: { constituency: { election: { code: { startsWith: "EL-2022" } } } } }),
    contests2022: await prisma.electionContest.count({ where: { constituency: { election: { code: { startsWith: "EL-2022" } } } } }),
  };
  if (before.users !== after.users || before.orgs !== after.orgs) throw new Error("User or party counts changed.");
  if (JSON.stringify(before.parties) !== JSON.stringify(after.parties)) throw new Error("A simulation party record changed.");
  if (JSON.stringify(before.elections2022) !== JSON.stringify(after.elections2022)) throw new Error("A 2022 election record changed.");
  if (before.seats2022 !== after.seats2022 || before.stations2022 !== after.stations2022 || before.contests2022 !== after.contests2022) {
    throw new Error("2022 constituency, station, or contest counts changed.");
  }
  console.log(JSON.stringify({ result, historical: { seats2022: after.seats2022, stations2022: after.stations2022, contests2022: after.contests2022, users: after.users, orgs: after.orgs } }));
} finally {
  await prisma.$disconnect();
}

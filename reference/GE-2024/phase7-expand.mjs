import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const backend = path.join(root, "backend");
const ref = path.join(root, "reference/GE-2024");
const require = createRequire(path.join(backend, "package.json"));
const { PrismaClient, Prisma } = require("@prisma/client");
const argon2 = require("argon2");
const { allocateUsername } = await import(pathToFileURL(path.join(backend, "src/auth/username.ts")).href);
const { isStrongPassword } = await import(pathToFileURL(path.join(backend, "src/auth/temp-password.ts")).href);
const seatsApi = await import(pathToFileURL(path.join(backend, "src/party/constituency-seat.ts")).href);
const { reservePartyConstituency, lockPartyConstituencies, partyConstituencyOccupant } = seatsApi;
const { createUnverifiedContestantIdentity } = await import(pathToFileURL(path.join(backend, "src/party/contestant-identity.ts")).href);
const rules = await import(pathToFileURL(path.join(backend, "src/registry/constituency-rules.ts")).href);
const { constituencyPrefixProblem, constituencyVoterProblem } = rules;
const { constituencyTile, voteSummary } = await import(pathToFileURL(path.join(backend, "src/results/tile-standing.ts")).href);
const { stationCandidatePlace } = await import(pathToFileURL(path.join(root, "src/features/results/stationTiles.ts")).href);
const { overviewTotals } = await import(pathToFileURL(path.join(root, "src/features/results/candidateOverviewMath.ts")).href);

const prisma = new PrismaClient();
const ELECTION_ID = "fcc71d9f-a391-4449-9315-7d602eeb8374";
const PTI_ID = "f2dac0dd-7aa3-4528-99e5-307fb4cd68af";
const ADMIN_EMAIL = "faizanrana951+adminimran2000@gmail.com";
const FAIZAN_EMAIL = "faizanshahid6233+0987654@gmail.com";
const PASSWORD = "Election@2024#Local";
const PARTY_IDS = {
  PTI: PTI_ID,
  "PML-N": "1e69e869-af1e-4027-b854-bb5f6ba506b9",
  PPP: "cdc49ae7-b304-47d9-93d7-c86b3fd51a77",
  TLP: "ba1a86af-2279-4267-918b-ecb0e7327e9d",
  "JUI-F": "a6dcd83f-1a5e-482f-b0fc-a24e53c135d1",
};
const SYMBOLS = { PTI: "Bat", "PML-N": "Tiger", PPP: "Arrow", TLP: "Crane", "JUI-F": "Book" };
const ORDER = ["PTI", "PML-N", "PPP", "TLP", "JUI-F"];
const SIMULATION_NOTE = "Simulation data for dashboard testing. Not an ECP Form-28 record.";
const FORM28_NOTE = "Selected from the official Form-28. Area rows matched the printed station total. This is not the full constituency voter roll.";

const FACILITIES = [
  ["Government Boys High School", "Male"],
  ["Government Girls High School", "Female"],
  ["Government Primary School", "Combined"],
  ["Government Boys Primary School", "Male"],
  ["Government Girls Primary School", "Female"],
  ["Basic Health Unit", "Combined"],
  ["Government Middle School", "Male"],
  ["Government Girls Middle School", "Female"],
  ["Union Council Office", "Male"],
  ["Town Hall", "Combined"],
];

const SEATS = [
  { code: "NA-104", name: "Faisalabad-X", province: "Punjab", assembly: "NA", district: "Faisalabad", mode: "ahead", pattern: [6, 2, 1], opponent: "PML-N" },
  { code: "NA-105", name: "Toba Tek Singh-I", province: "Punjab", assembly: "NA", district: "Toba Tek Singh", mode: "ahead", pattern: [5, 3, 1], opponent: "PPP" },
  { code: "NA-60", name: "Jhelum-I", province: "Punjab", assembly: "NA", district: "Jhelum", mode: "ahead", pattern: [5, 2, 2], opponent: "TLP" },
  { code: "PP-06", name: "Murree", province: "Punjab", assembly: "PA", district: "Murree", mode: "behind", pattern: [6, 2, 1], opponent: "PML-N" },
  { code: "PP-10", name: "Rawalpindi-IV", province: "Punjab", assembly: "PA", district: "Rawalpindi", mode: "waiting", pattern: [0, 0, 9], opponent: "PPP" },
  { code: "NA-193", name: "Shikarpur", province: "Sindh", assembly: "NA", district: "Shikarpur", mode: "ahead", pattern: [4, 3, 2], opponent: "JUI-F" },
  { code: "NA-195", name: "Larkana-II", province: "Sindh", assembly: "NA", district: "Larkana", mode: "behind", pattern: [5, 3, 1], opponent: "PPP" },
  { code: "NA-196", name: "Kamber Shahdadkot-I", province: "Sindh", assembly: "NA", district: "Kamber Shahdadkot", mode: "behind", pattern: [4, 3, 2], opponent: "TLP" },
  { code: "PS-03", name: "Jacobabad-III", province: "Sindh", assembly: "PA", district: "Jacobabad", mode: "behind", pattern: [5, 2, 2], opponent: "JUI-F" },
  { code: "PS-04", name: "Kashmore-I", province: "Sindh", assembly: "PA", district: "Kashmore", mode: "waiting", pattern: [0, 0, 9], opponent: "PML-N" },
  { code: "NA-24", name: "Charsadda-I", province: "Khyber Pakhtunkhwa", assembly: "NA", district: "Charsadda", mode: "ahead", pattern: [6, 1, 2], opponent: "PML-N" },
  { code: "NA-26", name: "Mohmand", province: "Khyber Pakhtunkhwa", assembly: "NA", district: "Mohmand", mode: "behind", pattern: [6, 1, 2], opponent: "PML-N" },
  { code: "PK-100", name: "Bannu-II", province: "Khyber Pakhtunkhwa", assembly: "PA", district: "Bannu", mode: "ahead", pattern: [5, 2, 2], opponent: "PPP" },
  { code: "PK-101", name: "Bannu-III", province: "Khyber Pakhtunkhwa", assembly: "PA", district: "Bannu", mode: "behind", pattern: [4, 2, 3], opponent: "PPP" },
  { code: "PK-105", name: "Lakki Marwat-I", province: "Khyber Pakhtunkhwa", assembly: "PA", district: "Lakki Marwat", mode: "waiting", pattern: [0, 0, 9], opponent: "TLP" },
  { code: "NA-256", name: "Khuzdar", province: "Balochistan", assembly: "NA", district: "Khuzdar", mode: "ahead", pattern: [4, 2, 3], opponent: "JUI-F" },
  { code: "NA-257", name: "Hub-cum-Lasbela-cum-Awaran", province: "Balochistan", assembly: "NA", district: "Hub", mode: "behind", pattern: [5, 2, 2], opponent: "TLP" },
  { code: "PB-05", name: "Loralai", province: "Balochistan", assembly: "PA", district: "Loralai", mode: "ahead", pattern: [5, 3, 1], opponent: "PPP" },
  { code: "PB-10", name: "Dera Bugti", province: "Balochistan", assembly: "PA", district: "Dera Bugti", mode: "tied", pattern: [3, 4, 2], opponent: "JUI-F" },
  { code: "PB-11", name: "Jhal Magsi", province: "Balochistan", assembly: "PA", district: "Jhal Magsi", mode: "tied", pattern: [2, 3, 4], opponent: "PML-N" },
];

const LOCALITIES = {
  "NA-105": ["Gojra", "Rajana", "Pir Mahal", "Kamalia", "Chuttiana", "Mongi Bangla", "Chak 302 GB", "Chak 333 GB", "Nawan Lahore", "Chak 344 GB"],
  "NA-60": ["Sanghoi", "Domeli", "Pind Dadan Khan", "Sohawa", "Dina", "Kala Gujran", "Rohtas", "Tahlianwala", "Chak Daulat", "Jalalpur Sharif"],
  "PP-06": ["Ghora Gali", "Bhurban", "Phagwari", "Ausia", "Charrapani", "Tret", "Lower Topa", "Darya Gali", "Numbal", "Sehr Bagla"],
  "PP-10": ["Dhoke Kala Khan", "Saddar", "Westridge", "Pirwadhai", "Tench Bhatta", "Dhoke Ratta", "Morgah", "Adiala", "Chaklala", "Khanna"],
  "NA-193": ["Lakhi", "Garhi Yasin", "Khanpur", "Rustam", "Bhirkan", "Humayun", "Lodra", "Sultan Kot", "Chak", "Dakhan"],
  "NA-195": ["Bakrani", "Dokri", "Ratodero", "Naudero", "Mahotta", "Arija", "Agani", "Badeh", "Rasheed Wagan", "Waris Dino Machhi"],
  "NA-196": ["Kamber", "Warah", "Miro Khan", "Nasirabad", "Qubo Saeed Khan", "Gaji Khuhawar", "Behram", "Acha", "Dost Ali", "Ber"],
  "PS-03": ["Thul", "Garhi Khairo", "Mubarakpur", "Joungal", "Dilmurad", "Sher Wah", "Misri", "Rind Wahi", "Karim Bux", "Allahabad"],
  "PS-04": ["Kandhkot", "Tangwani", "Ghouspur", "Buxapur", "Khewali", "Gublo", "Sodhi", "Dari", "Badani", "Haibat"],
  "NA-24": ["Tangi", "Shabqadar", "Umerzai", "Turangzai", "Rajjar", "Prang", "Utmanzai", "Dosehra", "Mandani", "Kangra"],
  "NA-26": ["Ghalanai", "Ekka Ghund", "Pindialai", "Lakaro", "Baizai", "Safi", "Halimzai", "Pandiali", "Yousaf Khel", "Danish Kol"],
  "PK-100": ["Domel", "Kakki", "Bazar Ahmad Khan", "Mandan", "Mama Khel", "Surani", "Hinjal", "Kachkot", "Sokari", "Jani Khel"],
  "PK-101": ["Township", "Nurar", "Ismail Khel", "Mumbati Barakzai", "Landi Dhok", "Fatima Khel", "Amandi", "Khander Khan Khel", "Shamshi Khel", "Begu Khel"],
  "PK-105": ["Serai Naurang", "Ghazni Khel", "Landiwah", "Taja Zai", "Dara Tang", "Pezi", "Abba Khel", "Shahbaz Khel", "Titter Khel", "Baist Khel"],
  "NA-256": ["Zehr", "Wadh", "Nal", "Saroon", "Karkh", "Baghbana", "Sasol", "Ferozabad", "Ornach", "Sun Chakoo"],
  "NA-257": ["Hub", "Uthal", "Bela", "Winder", "Awaran", "Gadani", "Sonmiani", "Lakhra", "Dureji", "Sakran"],
  "PB-05": ["Duki Road", "Mekhtar", "Pathan Kot", "Killi Nasir", "Shah Karez", "Zangiwal", "Killi Lahore", "Saddar Bazaar", "Circulaire Road", "Killi Abdul Rehman"],
  "PB-10": ["Sui", "Pirkoh", "Loti", "Bahoo", "Sangsela", "Habib Rahi", "Phailawagh", "Rashid", "Uch", "Gandoi"],
  "PB-11": ["Gandawa", "Jhal", "Mirpur", "Kot Magsi", "Barija", "Hathyari", "Saifabad", "Panjuk", "Gajan", "Akbarabad"],
};

const NA104 = [
  ["1", "Government Girls High School, Sidhu Pura (Male)-I", "Male", 2415, 0, 2415, 3],
  ["9", "Primary School, Akbar Abad (Male)-1", "Male", 2043, 0, 2043, 5],
  ["11", "Primary School, Akbar Abad (Male) II", "Male", 1242, 0, 1242, 6],
  ["15", "Sidhupura (Male)-I", "Male", 1330, 0, 1330, 7],
  ["29", "SAEED ABAD (Male)-I", "Male", 1118, 0, 1118, 9],
  ["33", "School, Near Grave Yard, Faiz Abad (Female)-I", "Female", 0, 1311, 1311, 10],
  ["49", "Colony, Street No. 7 Fsd", "Male", 806, 0, 806, 13],
  ["52", "Usman Ghani, Kashmir Road. (Female)-1", "Female", 0, 1739, 1739, 14],
  ["53", "Usman Ghani, Kashmir road. (Male)-II", "Male", 1980, 0, 1980, 14],
  ["54", "Usman Ghani, Kashmir Road. (Female)-II", "Female", 0, 1642, 1642, 14],
];

const CANDIDATES = [
  { name: "Tariq Mehmood Bhatti", email: "tariq.mehmood.bhatti@example.com", province: "Punjab", codes: ["NA-104", "PP-06"] },
  { name: "Ijaz Hussain", email: "ijaz.hussain@example.com", province: "Punjab", codes: ["NA-105"] },
  { name: "Rubina Kausar", email: "rubina.kausar@example.com", province: "Punjab", codes: ["NA-60"] },
  { name: "Khalid Mahmood", email: "khalid.mahmood@example.com", province: "Punjab", codes: ["PP-10"] },
  { name: "Allah Dino Jatoi", email: "allah.dino.jatoi@example.com", province: "Sindh", codes: ["NA-193", "PS-03"] },
  { name: "Shahnawaz Junejo", email: "shahnawaz.junejo@example.com", province: "Sindh", codes: ["NA-195"] },
  { name: "Parveen Akhtar", email: "parveen.akhtar@example.com", province: "Sindh", codes: ["NA-196"] },
  { name: "Imdad Ali Chandio", email: "imdad.ali.chandio@example.com", province: "Sindh", codes: ["PS-04"] },
  { name: "Gul Zaman Afridi", email: "gul.zaman.afridi@example.com", province: "Khyber Pakhtunkhwa", codes: ["NA-24", "PK-100"] },
  { name: "Noor ul Amin", email: "noor.ul.amin@example.com", province: "Khyber Pakhtunkhwa", codes: ["NA-26"] },
  { name: "Haji Rehman", email: "haji.rehman@example.com", province: "Khyber Pakhtunkhwa", codes: ["PK-101"] },
  { name: "Asmatullah Khan", email: "asmatullah.khan@example.com", province: "Khyber Pakhtunkhwa", codes: ["PK-105"] },
  { name: "Yar Muhammad Mengal", email: "yar.muhammad.mengal@example.com", province: "Balochistan", codes: ["NA-256"] },
  { name: "Abdul Lateef", email: "abdul.lateef@example.com", province: "Balochistan", codes: ["NA-257"] },
  { name: "Nasrullah Lehri", email: "nasrullah.lehri@example.com", province: "Balochistan", codes: ["PB-05"] },
  { name: "Shah Zaman Bugti", email: "shah.zaman.bugti@example.com", province: "Balochistan", codes: ["PB-10"] },
  { name: "Zahid Ali Magsi", email: "zahid.ali.magsi@example.com", province: "Balochistan", codes: ["PB-11"] },
];

const AGENT_POOLS = {
  Punjab: pairs(["Arslan", "Bilal", "Faisal", "Huma", "Kamran", "Lubna", "Naeem", "Qasim", "Sana", "Waqas"], ["Gondal", "Warraich", "Malik", "Randhawa", "Sial"]),
  Sindh: pairs(["Asad", "Barkat", "Fahmeeda", "Ghous", "Hanif", "Iqbal", "Jameel", "Khadija", "Liaquat", "Qadir"], ["Memon", "Qureshi", "Talpur", "Laghari", "Panhwar"]),
  "Khyber Pakhtunkhwa": pairs(["Ajmal", "Behram", "Daud", "Ehsan", "Fawad", "Haroon", "Ismail", "Kamal", "Latif", "Mian"], ["Marwat", "Orakzai", "Shinwari", "Wazir", "Hoti"]),
  Balochistan: pairs(["Atta", "Changez", "Dilawar", "Fateh", "Ghulam", "Hayat", "Ibrahim", "Jalal", "Khuda", "Lashkar"], ["Bizenjo", "Notezai", "Raisani", "Sanjrani", "Umrani"]),
};

const OPPOSITION_GIVEN = ["Imtiaz", "Nadeem", "Sajjad", "Rafiq", "Yasir", "Noman", "Shahbaz", "Waseem", "Akram", "Saleem", "Majeed", "Zubair", "Tahir", "Naveed", "Sohail", "Junaid", "Kashif", "Amjad", "Farhan", "Saqib"];

function pairs(given, family) {
  return given.flatMap((first) => family.map((last) => `${first} ${last}`));
}

function fail(message) {
  throw new Error(message);
}

function emailFor(fullName) {
  return `${fullName.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "")}@example.com`;
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function writeCsv(file, header, rows) {
  const lines = [header, ...rows.map((row) => header.map((key) => csvCell(row[key])))];
  fs.writeFileSync(path.join(ref, file), `${lines.map((line) => line.join(",")).join("\n")}\n`);
}

function simulatedVoters(code, index, kind) {
  const seed = ([...code].reduce((sum, char) => sum + char.charCodeAt(0), 0) * 31 + (index + 1) * 97) % 10007;
  const total = 860 + (seed % 980);
  if (kind === "Male") return [total, 0, total];
  if (kind === "Female") return [0, total, total];
  const male = 320 + (seed % (total - 640));
  return [male, total - male, total];
}

function buildStations() {
  const rows = [];
  for (const seat of SEATS) {
    if (seat.code === "NA-104") {
      for (const [number, name, kind, male, female, total, page] of NA104) {
        rows.push({
          constituency_code: seat.code,
          station_number: number,
          station_name: name,
          station_type: kind,
          male_registered_voters: male,
          female_registered_voters: female,
          total_registered_voters: total,
          source_filename: "NA-104.pdf",
          source_page: page,
          record_origin: "FORM28",
          notes: FORM28_NOTE,
          province: seat.province,
          district: seat.district,
        });
      }
      continue;
    }
    const places = LOCALITIES[seat.code];
    if (!places || places.length !== 10) fail(`${seat.code} does not have 10 simulation localities.`);
    places.forEach((place, index) => {
      const [facility, kind] = FACILITIES[index];
      const [male, female, total] = simulatedVoters(seat.code, index, kind);
      rows.push({
        constituency_code: seat.code,
        station_number: String(index + 1),
        station_name: `${facility}, ${place}`,
        station_type: kind,
        male_registered_voters: male,
        female_registered_voters: female,
        total_registered_voters: total,
        source_filename: "SIMULATION",
        source_page: "",
        record_origin: "SIMULATION",
        notes: SIMULATION_NOTE,
        province: seat.province,
        district: seat.district,
      });
    });
  }
  return rows;
}

function validateMaster(stations) {
  if (!isStrongPassword(PASSWORD)) fail("The simulation password does not meet the password rule.");
  if (SEATS.length !== 20) fail("Expected 20 additional constituencies.");
  const byProvince = {};
  for (const seat of SEATS) {
    const assembly = seat.assembly === "NA" ? "National Assembly" : "Provincial Assembly";
    const problem = constituencyPrefixProblem(seat.code, seat.province, assembly);
    if (problem) fail(problem);
    const list = stations.filter((row) => row.constituency_code === seat.code);
    if (list.length !== 10) fail(`${seat.code} does not have 10 stations.`);
    const male = list.reduce((sum, row) => sum + row.male_registered_voters, 0);
    const female = list.reduce((sum, row) => sum + row.female_registered_voters, 0);
    const total = list.reduce((sum, row) => sum + row.total_registered_voters, 0);
    const voterProblem = constituencyVoterProblem(total, male, female);
    if (voterProblem) fail(`${seat.code}: ${voterProblem}`);
    for (const station of list) {
      if (station.male_registered_voters + station.female_registered_voters !== station.total_registered_voters) {
        fail(`${seat.code} station ${station.station_number} voters do not add up.`);
      }
      if (station.record_origin === "SIMULATION" && !station.notes.includes("Not an ECP")) fail(`${seat.code} simulation note is missing.`);
      if (station.record_origin === "FORM28" && seat.code !== "NA-104") fail(`${seat.code} is marked as Form-28.`);
    }
    const key = `${seat.province}:${seat.assembly}`;
    byProvince[key] = (byProvince[key] || 0) + 1;
    if (seat.pattern.reduce((sum, value) => sum + value, 0) !== 9) fail(`${seat.code} station pattern is not 9 assigned stations.`);
  }
  const expected = {
    "Punjab:NA": 3, "Punjab:PA": 2, "Sindh:NA": 3, "Sindh:PA": 2,
    "Khyber Pakhtunkhwa:NA": 2, "Khyber Pakhtunkhwa:PA": 3, "Balochistan:NA": 2, "Balochistan:PA": 3,
  };
  if (JSON.stringify(byProvince) !== JSON.stringify(expected)) fail(`Assembly distribution is ${JSON.stringify(byProvince)}.`);
  const form28 = stations.filter((row) => row.record_origin === "FORM28");
  const simulated = stations.filter((row) => row.record_origin === "SIMULATION");
  if (form28.length !== 10 || simulated.length !== 190) fail("Station origin counts are not 10 Form-28 and 190 simulation.");
  const covered = CANDIDATES.flatMap((row) => row.codes);
  if (new Set(covered).size !== 20 || covered.length !== 20) fail("Candidate coverage is not 20 constituencies.");
  if (CANDIDATES.filter((row) => row.codes.length === 2).length !== 3) fail("Expected 3 two-seat candidates.");
  if (CANDIDATES.filter((row) => row.codes.length === 1).length !== 14) fail("Expected 14 one-seat candidates.");
}

function oppositionName(seatIndex, partyIndex) {
  const family = ["Chaudhry", "Abbasi", "Qureshi", "Shah"][partyIndex];
  const given = OPPOSITION_GIVEN[(seatIndex + partyIndex * 7) % OPPOSITION_GIVEN.length];
  return `${given} ${family}`;
}

function turnout(registered, index) {
  const rates = [0.29, 0.36, 0.43, 0.51, 0.57, 0.62, 0.68, 0.73];
  let total = Math.floor(registered * rates[index % rates.length]);
  if (total < 12) total = Math.min(registered, 12);
  return Math.min(registered, total);
}

function votesFor(mode, opponentIndex, total, narrow) {
  if (total < 12 || opponentIndex < 1) return null;
  const slots = [1, 1, 1, 1, 1];
  let rest = total - 5;
  const others = [1, 2, 3, 4].filter((index) => index !== opponentIndex);
  if (mode === "tied") {
    const pair = Math.floor(rest * (narrow ? 0.28 : 0.36));
    slots[0] += pair;
    slots[opponentIndex] += pair;
    rest -= pair * 2;
    let guard = 0;
    while (rest > 0 && guard < 10000) {
      const index = others[guard % others.length];
      const gap = narrow ? 2 : Math.min(14, Math.max(5, Math.floor(slots[0] * 0.16)));
      if (slots[index] < slots[0] - gap) {
        slots[index] += 1;
        rest -= 1;
      } else if (rest >= 2) {
        slots[0] += 1;
        slots[opponentIndex] += 1;
        rest -= 2;
      } else return null;
      guard += 1;
    }
    return rest === 0 ? slots : null;
  }
  const leader = mode === "ahead" ? 0 : opponentIndex;
  const trailer = mode === "ahead" ? opponentIndex : 0;
  const leaderVotes = Math.floor(rest * (narrow ? 0.34 : 0.52));
  const margin = narrow ? Math.max(4, Math.floor(rest * 0.04)) : Math.max(31, Math.floor(rest * 0.18));
  const trailerVotes = leaderVotes - margin;
  if (trailerVotes < 1) return null;
  slots[leader] += leaderVotes;
  slots[trailer] += trailerVotes;
  rest -= leaderVotes + trailerVotes;
  let guard = 0;
  while (rest > 0 && guard < 10000) {
    const index = others[guard % others.length];
    if (slots[index] < slots[trailer] - 1) {
      slots[index] += 1;
      rest -= 1;
    } else {
      slots[leader] += 1;
      rest -= 1;
    }
    guard += 1;
  }
  const highestOther = Math.max(...slots.filter((_, index) => index !== 0));
  if (mode === "ahead" && slots[0] <= highestOther) return null;
  if (mode === "behind" && !(slots[opponentIndex] > slots[0] && slots[opponentIndex] >= highestOther)) return null;
  return rest === 0 ? slots : null;
}

function stationVotes(mode, opponentIndex, registered, index) {
  let total = turnout(registered, index);
  const narrow = index % 3 === 0;
  while (total >= 12) {
    const votes = votesFor(mode, opponentIndex, total, narrow);
    if (votes && votes.reduce((sum, value) => sum + value, 0) === total && votes.every((value) => value >= 1) && total <= registered) return votes;
    total -= 1;
  }
  fail(`Could not fit a ${mode} result inside ${registered} registered voters.`);
}

function writeMasterCsv(stations) {
  writeCsv("GE-2024-Expansion-Constituencies.csv", [
    "constituency_code", "constituency_name", "assembly", "province", "district", "election_code",
    "simulation_male_voters", "simulation_female_voters", "simulation_registered_voters", "station_count", "form28_station_count", "simulation_station_count", "notes",
  ], SEATS.map((seat) => {
    const list = stations.filter((row) => row.constituency_code === seat.code);
    const form28 = list.filter((row) => row.record_origin === "FORM28").length;
    return {
      constituency_code: seat.code,
      constituency_name: seat.name,
      assembly: seat.assembly,
      province: seat.province,
      district: seat.district,
      election_code: "GE-2024",
      simulation_male_voters: list.reduce((sum, row) => sum + row.male_registered_voters, 0),
      simulation_female_voters: list.reduce((sum, row) => sum + row.female_registered_voters, 0),
      simulation_registered_voters: list.reduce((sum, row) => sum + row.total_registered_voters, 0),
      station_count: 10,
      form28_station_count: form28,
      simulation_station_count: list.length - form28,
      notes: form28 ? "Ten stations were read from Form-28 where the area rows matched the printed total. The constituency total is only those stations." : "Constituency code and name are from the ECP GE-2024 list. All ten polling stations are simulation records.",
    };
  }));
  writeCsv("GE-2024-Expansion-Polling-Stations.csv", [
    "constituency_code", "station_number", "station_name", "station_type", "male_registered_voters", "female_registered_voters", "total_registered_voters", "source_filename", "source_page", "record_origin", "notes",
  ], stations);
}

async function footprint() {
  const [users, seats2022, stations2022, results, evidence] = await Promise.all([
    prisma.user.findMany({ select: { id: true, email: true, status: true, updatedAt: true } }),
    prisma.constituency.count({ where: { election: { code: { startsWith: "EL-2022" } } } }),
    prisma.pollingStation.count({ where: { constituency: { election: { code: { startsWith: "EL-2022" } } } } }),
    prisma.resultSubmission.count(),
    prisma.resultEvidence.count(),
  ]);
  return { users, seats2022, stations2022, results, evidence };
}

function assertUntouched(before, after, label) {
  const beforeById = new Map(before.users.map((user) => [user.id, `${user.status}|${user.updatedAt.toISOString()}`]));
  for (const user of after.users) {
    if (beforeById.has(user.id) && beforeById.get(user.id) !== `${user.status}|${user.updatedAt.toISOString()}`) {
      fail(`${label} changed an existing account: ${user.email}`);
    }
  }
  if (before.seats2022 !== after.seats2022 || before.stations2022 !== after.stations2022) fail(`${label} changed 2022 records.`);
}

async function loadElection() {
  const election = await prisma.election.findUnique({
    where: { code: "GE-2024" },
    include: { typeSelections: { include: { electionType: true } }, assemblySelections: { include: { assemblyBody: true } } },
  });
  if (!election || election.id !== ELECTION_ID || election.status !== "SCHEDULED") fail("GE-2024 is not the expected open election.");
  const types = Object.fromEntries(election.typeSelections.map((row) => [row.electionType.code, row.electionType]));
  const bodies = Object.fromEntries(election.assemblySelections.map((row) => [row.assemblyBody.code, row.assemblyBody]));
  if (!types.NA || !types.PA || !bodies.NA || !bodies.PA) fail("GE-2024 is not linked to both assemblies.");
  return { election, types, bodies };
}

async function insertSeats(stations) {
  const existing = await prisma.constituency.findMany({
    where: { electionId: ELECTION_ID, code: { in: SEATS.map((seat) => seat.code) } },
    include: { pollingStations: true },
  });
  if (existing.length === 20) {
    for (const seat of SEATS) {
      const current = existing.find((row) => row.code === seat.code);
      const planned = stations.filter((row) => row.constituency_code === seat.code);
      if (!current || current.pollingStations.length !== 10) fail(`${seat.code} already exists with a different station count.`);
      const male = planned.reduce((sum, row) => sum + row.male_registered_voters, 0);
      const female = planned.reduce((sum, row) => sum + row.female_registered_voters, 0);
      const total = planned.reduce((sum, row) => sum + row.total_registered_voters, 0);
      if (current.registeredVoters !== total || current.maleRegisteredVoters !== male || current.femaleRegisteredVoters !== female) {
        fail(`${seat.code} already exists with different voter totals.`);
      }
    }
    return "already-present";
  }
  if (existing.length) fail(`Partial constituency insert found (${existing.length}).`);
  const { election, types, bodies } = await loadElection();
  await prisma.$transaction(async (tx) => {
    for (const seat of SEATS) {
      const list = stations.filter((row) => row.constituency_code === seat.code);
      const created = await tx.constituency.create({
        data: {
          electionId: election.id,
          code: seat.code,
          name: seat.name,
          province: seat.province,
          district: seat.district,
          registeredVoters: list.reduce((sum, row) => sum + row.total_registered_voters, 0),
          maleRegisteredVoters: list.reduce((sum, row) => sum + row.male_registered_voters, 0),
          femaleRegisteredVoters: list.reduce((sum, row) => sum + row.female_registered_voters, 0),
          electionTypeId: types[seat.assembly].id,
          assemblyBodyId: bodies[seat.assembly].id,
          isSynthetic: election.isSynthetic,
        },
      });
      const contest = await tx.electionContest.create({
        data: { constituencyId: created.id, contestTitle: `${election.title.trim()} - ${seat.code}` },
      });
      for (const station of list) {
        const pollingStation = await tx.pollingStation.create({
          data: {
            constituencyId: created.id,
            stationNumber: station.station_number,
            name: station.station_name,
            province: seat.province,
            district: seat.district,
            area: station.station_type,
            fullAddress: `${station.station_name}, ${seat.district}, ${seat.province}`,
            registeredVoters: station.total_registered_voters,
            maleVoters: station.male_registered_voters,
            femaleVoters: station.female_registered_voters,
            genderType: station.station_type,
            totalBooths: 1,
            isSynthetic: election.isSynthetic,
            provenance: station.record_origin === "SIMULATION" ? "SIMULATION" : "SUPER_ADMIN",
            verificationStatus: "UNVERIFIED",
          },
        });
        await tx.stationContestLink.create({ data: { pollingStationId: pollingStation.id, contestId: contest.id } });
      }
    }
  }, { timeout: 60000 });
  return "inserted";
}

async function insertCandidates() {
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, include: { organization: true } });
  if (!admin || admin.role !== "PARTY_ADMIN" || admin.status !== "ACTIVE" || admin.organization?.code !== "PTI") {
    fail("Imran Khan's PTI Party Admin account is not active.");
  }
  const constituencies = new Map((await prisma.constituency.findMany({
    where: { electionId: ELECTION_ID, code: { in: SEATS.map((seat) => seat.code) } },
    include: { contests: true },
  })).map((seat) => [seat.code, seat]));
  if (constituencies.size !== 20) fail("The 20 new constituencies are not all present.");
  const existing = await prisma.user.findMany({
    where: { email: { in: CANDIDATES.map((row) => row.email) } },
    include: { candidateProfile: { include: { contestRegistrations: { include: { contest: { include: { constituency: true } } } } } } },
  });
  if (existing.length === 17) return "already-present";
  if (existing.length) fail(`Partial candidate insert found (${existing.length}).`);
  const passwordHash = await argon2.hash(PASSWORD);
  await prisma.$transaction(async (tx) => {
    const ids = CANDIDATES.flatMap((row) => row.codes.map((code) => constituencies.get(code).id));
    await lockPartyConstituencies(tx, admin.organizationId, ids);
    for (const row of CANDIDATES) {
      for (const code of row.codes) {
        const occupant = await partyConstituencyOccupant(tx, {
          organizationId: admin.organizationId,
          electionId: ELECTION_ID,
          constituencyId: constituencies.get(code).id,
        });
        if (occupant) fail(`${code} is already assigned to ${occupant}.`);
      }
      const username = await allocateUsername(tx, row.name, "candidate");
      const user = await tx.user.create({
        data: {
          email: row.email,
          username,
          fullName: row.name,
          passwordHash,
          role: "CANDIDATE",
          status: "ACTIVE",
          organizationId: admin.organizationId,
        },
      });
      const profile = await tx.candidateProfile.create({
        data: {
          userId: user.id,
          organizationId: admin.organizationId,
          assignedContestId: constituencies.get(row.codes[0]).contests[0].id,
        },
      });
      for (const code of row.codes) {
        const seat = constituencies.get(code);
        await reservePartyConstituency(tx, {
          organizationId: admin.organizationId,
          electionId: ELECTION_ID,
          constituencyId: seat.id,
          candidateProfileId: profile.id,
          exceptProfileId: profile.id,
          alreadyLocked: true,
        });
        await tx.candidateContestRegistration.create({ data: { candidateProfileId: profile.id, contestId: seat.contests[0].id } });
        await tx.auditLog.create({
          data: {
            userId: admin.id,
            organizationId: admin.organizationId,
            action: "CANDIDATE_ASSIGNED_TO_CONTEST",
            entityType: "CandidateProfile",
            entityId: profile.id,
            metadata: {
              candidateUserId: user.id,
              contestId: seat.contests[0].id,
              constituencyId: seat.id,
              constituencyCode: code,
              electionId: ELECTION_ID,
              approvedByPartyAdmin: true,
              invitationSent: false,
              simulation: true,
            },
          },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: admin.id,
          organizationId: admin.organizationId,
          action: "CANDIDATE_ACCOUNT_CREATED",
          entityType: "User",
          entityId: user.id,
          metadata: {
            username,
            contestIds: row.codes.map((code) => constituencies.get(code).contests[0].id),
            electionId: ELECTION_ID,
            status: "ACTIVE",
            approvedByPartyAdmin: true,
            invitationSent: false,
            simulation: true,
          },
        },
      });
    }
  }, { timeout: 90000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return "inserted";
}

async function insertBallots() {
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  const parties = await prisma.organization.findMany({ where: { id: { in: Object.values(PARTY_IDS) } } });
  const byId = new Map(parties.map((party) => [party.id, party]));
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID, code: { in: SEATS.map((seat) => seat.code) } } },
    include: { constituency: true },
  });
  if (contests.length !== 20) fail("New contests are missing.");
  const existing = await prisma.contestantRoster.count({
    where: { organizationId: PTI_ID, contestId: { in: contests.map((contest) => contest.id) } },
  });
  if (existing === 20) return "already-present";
  if (existing) fail(`Partial ballot insert found (${existing}).`);
  const registrations = await prisma.candidateContestRegistration.findMany({
    where: { contestId: { in: contests.map((contest) => contest.id) }, candidateProfile: { organizationId: PTI_ID } },
    include: { candidateProfile: { include: { user: true } } },
  });
  await prisma.$transaction(async (tx) => {
    for (const [seatIndex, seat] of SEATS.entries()) {
      const contest = contests.find((row) => row.constituency.code === seat.code);
      const assigned = registrations.filter((row) => row.contestId === contest.id);
      if (assigned.length !== 1) fail(`${seat.code} does not have one PTI candidate.`);
      const user = assigned[0].candidateProfile.user;
      const names = [user.fullName];
      const created = [];
      for (const [partyIndex, code] of ORDER.entries()) {
        const own = code === "PTI";
        const displayName = own ? user.fullName : oppositionName(seatIndex, partyIndex - 1);
        names.push(displayName);
        const party = byId.get(PARTY_IDS[code]);
        const identity = await createUnverifiedContestantIdentity(tx, {
          contestId: contest.id,
          organizationId: PTI_ID,
          displayName,
          affiliation: own ? "OWN_PARTY" : "OPPOSING_PARTY",
          partyName: party.name,
          symbol: SYMBOLS[code],
          isIndependent: false,
        });
        const row = await tx.contestCandidate.create({
          data: {
            contestId: contest.id,
            identityId: identity.id,
            candidateProfileId: own ? assigned[0].candidateProfileId : null,
            candidateName: displayName,
            partyName: party.name,
            partySymbol: SYMBOLS[code],
            ballotNumber: partyIndex + 1,
            managedByOrganizationId: PTI_ID,
            affiliation: own ? "OWN_PARTY" : "OPPOSING_PARTY",
            isIndependent: false,
            rosterStatus: "ACTIVE",
          },
        });
        await tx.auditLog.create({
          data: {
            userId: admin.id,
            organizationId: PTI_ID,
            action: "CONTESTANT_CREATED",
            entityType: "ContestCandidate",
            entityId: row.id,
            metadata: { contestId: contest.id, constituencyCode: seat.code, ballotNumber: row.ballotNumber, simulation: true, invitationSent: false },
          },
        });
        created.push(row);
      }
      if (new Set(names.map((name) => name.toLocaleLowerCase())).size !== 5) fail(`${seat.code} has a duplicate contestant name.`);
      const roster = await tx.contestantRoster.create({ data: { organizationId: PTI_ID, contestId: contest.id } });
      const snapshot = created.map((row) => ({
        id: row.id,
        displayName: row.candidateName,
        affiliation: row.affiliation,
        partyName: row.partyName,
        isIndependent: false,
        symbol: row.partySymbol,
        ballotNumber: row.ballotNumber,
        candidateProfileId: row.candidateProfileId,
      }));
      const versionRow = await tx.contestantRosterVersion.create({
        data: { rosterId: roster.id, version: 1, publishedByUserId: admin.id, contestantCount: 5, snapshot },
      });
      const now = new Date();
      await tx.contestantRoster.update({
        where: { id: roster.id },
        data: {
          status: "PUBLISHED",
          version: 1,
          reviewedAt: now,
          reviewedByUserId: admin.id,
          publishedAt: now,
          publishedByUserId: admin.id,
          officiallyVerified: false,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: admin.id,
          organizationId: PTI_ID,
          action: "CONTESTANT_ROSTER_PUBLISHED",
          entityType: "ContestantRoster",
          entityId: roster.id,
          metadata: { contestId: contest.id, version: 1, snapshotId: versionRow.id, contestantCount: 5, officiallyVerified: false, simulation: true },
        },
      });
    }
  }, { timeout: 120000 });
  return "inserted";
}

function planAgents(seatRows) {
  const cursor = {};
  const plan = [];
  for (const seat of seatRows) {
    const pool = AGENT_POOLS[seat.province];
    const start = cursor[seat.province] || 0;
    const chosen = pool.slice(start, start + 10);
    if (chosen.length !== 10) fail(`Not enough agent names for ${seat.province}.`);
    cursor[seat.province] = start + 10;
    const stations = [...seat.stations].sort((a, b) => Number(a.stationNumber) - Number(b.stationNumber));
    chosen.forEach((fullName, index) => {
      plan.push({
        fullName,
        email: emailFor(fullName),
        code: seat.code,
        contestId: seat.contestId,
        candidateId: seat.candidateId,
        candidateName: seat.candidateName,
        station: index < 9 ? stations[index] : null,
      });
    });
  }
  if (plan.length !== 200 || new Set(plan.map((row) => row.email)).size !== 200) fail("Agent plan is not 200 unique accounts.");
  if (plan.filter((row) => row.station).length !== 180) fail("Agent plan is not 180 assignments.");
  return plan;
}

async function insertAgents(plan) {
  const existing = await prisma.user.count({ where: { email: { in: plan.map((row) => row.email) } } });
  if (existing === 200) return "already-present";
  if (existing) fail(`Partial agent insert found (${existing}).`);
  const passwordHash = await argon2.hash(PASSWORD);
  await prisma.$transaction(async (tx) => {
    for (const agent of plan) {
      const username = await allocateUsername(tx, agent.fullName, "agent");
      const user = await tx.user.create({
        data: {
          email: agent.email,
          username,
          fullName: agent.fullName,
          passwordHash,
          role: "POLLING_AGENT",
          status: "ACTIVE",
          organizationId: PTI_ID,
        },
      });
      const request = await tx.agentRegistrationRequest.create({
        data: {
          organizationId: PTI_ID,
          contestId: agent.contestId,
          fullName: agent.fullName,
          email: agent.email,
          passwordHash,
          status: "APPROVED",
          reviewedByUserId: agent.candidateId,
          createdUserId: user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: agent.candidateId,
          organizationId: PTI_ID,
          action: "POLLING_AGENT_ACCOUNT_CREATED",
          entityType: "User",
          entityId: user.id,
          metadata: { username, contestId: agent.contestId, status: "ACTIVE", invitationSent: false, simulation: true },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: agent.candidateId,
          organizationId: PTI_ID,
          action: "AGENT_REQUEST_APPROVED",
          entityType: "AgentRegistrationRequest",
          entityId: request.id,
          metadata: { userId: user.id, contestId: agent.contestId, invitationSent: false, simulation: true },
        },
      });
      if (!agent.station) continue;
      const assignment = await tx.pollingAgentAssignment.create({
        data: {
          organizationId: PTI_ID,
          userId: user.id,
          pollingStationId: agent.station.id,
          contestId: agent.contestId,
          assignedByUserId: agent.candidateId,
          isPrimary: true,
          status: "ACTIVE",
        },
      });
      await tx.auditLog.create({
        data: {
          userId: agent.candidateId,
          organizationId: PTI_ID,
          action: "POLLING_AGENT_ASSIGNED",
          entityType: "PollingAgentAssignment",
          entityId: assignment.id,
          metadata: { agentUserId: user.id, pollingStationId: agent.station.id, contestId: agent.contestId, simulation: true },
        },
      });
      agent.username = username;
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 180000 });
  return "inserted";
}

async function loadNewSeats() {
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID, code: { in: SEATS.map((seat) => seat.code) } } },
    include: {
      constituency: true,
      candidates: { where: { managedByOrganizationId: PTI_ID, rosterStatus: "ACTIVE" }, orderBy: { ballotNumber: "asc" } },
      contestRegistrations: { include: { candidateProfile: { include: { user: true } } } },
    },
  });
  const stations = await prisma.pollingStation.findMany({
    where: { constituency: { electionId: ELECTION_ID, code: { in: SEATS.map((seat) => seat.code) } } },
  });
  return SEATS.map((seat) => {
    const contest = contests.find((row) => row.constituency.code === seat.code);
    if (!contest || contest.contestRegistrations.length !== 1) fail(`${seat.code} candidate link is missing.`);
    const seatStations = stations.filter((row) => row.constituencyId === contest.constituencyId);
    if (seatStations.length !== 10) fail(`${seat.code} does not have 10 stored stations.`);
    return {
      ...seat,
      contestId: contest.id,
      contest,
      stations: seatStations,
      candidateId: contest.contestRegistrations[0].candidateProfile.user.id,
      candidateName: contest.contestRegistrations[0].candidateProfile.user.fullName,
    };
  });
}

function buildResultPlan(seatRows) {
  const plan = [];
  for (const seat of seatRows) {
    const contestants = seat.contest.candidates;
    if (contestants.length !== 5) fail(`${seat.code} does not have five contestants.`);
    const own = contestants.find((row) => row.affiliation === "OWN_PARTY");
    const opponent = contestants.find((row) => row.partySymbol === SYMBOLS[seat.opponent]);
    if (!own || !opponent) fail(`${seat.code} is missing a PTI or ${seat.opponent} contestant.`);
    const stations = [...seat.stations].sort((a, b) => Number(a.stationNumber) - Number(b.stationNumber));
    const assigned = stations.slice(0, 9);
    const [completedCount, progressCount] = seat.pattern;
    assigned.forEach((station, index) => {
      const completed = index < completedCount;
      const inProgress = index >= completedCount && index < completedCount + progressCount;
      const votes = completed || inProgress
        ? stationVotes(seat.mode === "tied" ? "tied" : seat.mode, contestants.findIndex((row) => row.id === opponent.id), station.registeredVoters, index + Number(station.stationNumber))
        : null;
      plan.push({ seat, station, contestants, own, votes, completed, inProgress });
    });
    plan.push({ seat, station: stations[9], contestants, own, votes: null, completed: false, inProgress: false });
  }
  const reported = plan.filter((row) => row.votes);
  if (reported.length !== 120) fail(`Planned ${reported.length} reported stations.`);
  if (reported.filter((row) => row.completed).length !== 80) fail("Planned completed stations are not 80.");
  if (reported.filter((row) => row.inProgress).length !== 40) fail("Planned in-progress stations are not 40.");
  if (plan.filter((row) => !row.votes).length !== 80) fail("Planned waiting stations are not 80.");
  const byCode = new Map();
  for (const row of plan) {
    const list = byCode.get(row.seat.code) || [];
    list.push(row);
    byCode.set(row.seat.code, list);
  }
  const tiles = [];
  for (const [code, rows] of byCode) {
    const reportedRows = rows.filter((row) => row.votes);
    const tile = constituencyTile(rows[0].own.id, reportedRows.map((row) => ({
      entries: row.contestants.map((contestant, index) => ({ contestantId: contestant.id, votes: row.votes[index] })),
    })));
    if (tile.standing !== rows[0].seat.mode) fail(`${code} calculated ${tile.standing}, expected ${rows[0].seat.mode}.`);
    for (const row of reportedRows) {
      const place = stationCandidatePlace(row.contestants.map((contestant, index) => ({
        isOwn: contestant.id === row.own.id,
        votes: row.votes[index],
      })), false);
      if (place.kind === "unreported" || place.kind === "disputed") fail(`${code} station ${row.station.stationNumber} did not calculate a place.`);
      if (row.votes.reduce((sum, value) => sum + value, 0) > row.station.registeredVoters) fail(`${code} votes exceed registered voters.`);
    }
    tiles.push({ contestId: code, constituencyCode: code, electionTypeId: null, electionTypeName: null, stationsReported: reportedRows.length, totalStations: 10, tileStanding: tile.standing });
  }
  const totals = overviewTotals(tiles);
  if (totals.ahead !== 8 || totals.behind !== 7 || totals.tied !== 2 || totals.waiting !== 3) {
    fail(`New performance is ${totals.ahead}/${totals.behind}/${totals.tied}/${totals.waiting}.`);
  }
  return plan;
}

async function insertResults(plan) {
  const stationIds = plan.filter((row) => row.votes).map((row) => row.station.id);
  const assignments = await prisma.pollingAgentAssignment.findMany({
    where: { organizationId: PTI_ID, status: "ACTIVE", pollingStationId: { in: stationIds } },
  });
  const agentByStation = new Map(assignments.map((row) => [row.pollingStationId, row.userId]));
  if (agentByStation.size !== stationIds.length) fail("A reported station does not have an assigned polling agent.");
  const existing = await prisma.resultSubmission.count({
    where: { idempotencyKey: { in: stationIds.map((id) => `ge2024-expand-provisional:${id}`) } },
  });
  if (existing === 120) return "already-present";
  if (existing) fail(`Partial result insert found (${existing}).`);
  await prisma.$transaction(async (tx) => {
    const locked = new Set();
    for (const row of plan.filter((item) => item.votes)) {
      const roster = await tx.contestantRoster.findUnique({
        where: { organizationId_contestId: { organizationId: PTI_ID, contestId: row.seat.contestId } },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });
      const version = roster?.versions[0];
      if (!roster || !version) fail(`${row.seat.code} ballot list is missing.`);
      if (!locked.has(row.seat.contestId) && roster.status === "PUBLISHED") {
        await tx.contestantRoster.update({ where: { id: roster.id }, data: { status: "LOCKED", lockedAt: new Date() } });
        await tx.auditLog.create({
          data: {
            userId: row.seat.candidateId,
            organizationId: PTI_ID,
            action: "CONTESTANT_ROSTER_LOCKED",
            entityType: "ContestantRoster",
            entityId: roster.id,
            metadata: { contestId: row.seat.contestId, versionId: version.id, simulation: true },
          },
        });
        locked.add(row.seat.contestId);
      }
      const total = row.votes.reduce((sum, value) => sum + value, 0);
      const submittingUserId = agentByStation.get(row.station.id);
      const provisional = await tx.resultSubmission.create({
        data: {
          organizationId: PTI_ID,
          contestId: row.seat.contestId,
          pollingStationId: row.station.id,
          submittingUserId,
          contestantRosterVersionId: version.id,
          version: 1,
          isLatestAccepted: true,
          reportKind: "PARTY_REPORTED_CANDIDATE_VOTES",
          voteEventKind: "INCREMENT",
          incrementAmount: total,
          previousTotal: 0,
          numericalStatus: "PROVISIONAL_ACCEPTED",
          evidenceStatus: "EVIDENCE_PENDING",
          verificationStatus: "PENDING_REVIEW",
          totalBallotsCast: total,
          validBallots: total,
          rejectedBallots: 0,
          idempotencyKey: `ge2024-expand-provisional:${row.station.id}`,
          voteEntries: { create: row.contestants.map((contestant, index) => ({ contestCandidateId: contestant.id, votesReceived: row.votes[index] })) },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: row.seat.candidateId,
          organizationId: PTI_ID,
          action: "PARTY_REPORTED_CONTESTANT_ADDITIONS",
          entityType: "ResultSubmission",
          entityId: provisional.id,
          metadata: { contestId: row.seat.contestId, pollingStationId: row.station.id, cumulativeTotal: total, simulation: true },
        },
      });
      await tx.stationCountingState.create({
        data: { organizationId: PTI_ID, contestId: row.seat.contestId, pollingStationId: row.station.id, status: "IN_PROGRESS" },
      });
      if (!row.completed) continue;
      const finalResult = await tx.resultSubmission.create({
        data: {
          organizationId: PTI_ID,
          contestId: row.seat.contestId,
          pollingStationId: row.station.id,
          submittingUserId,
          contestantRosterVersionId: version.id,
          version: 1,
          isLatestAccepted: true,
          reportKind: "STATION_COMPLETE_RESULT",
          voteEventKind: "INITIAL",
          numericalStatus: "PROVISIONAL_ACCEPTED",
          evidenceStatus: "EVIDENCE_PENDING",
          verificationStatus: "PENDING_REVIEW",
          totalBallotsCast: total,
          validBallots: total,
          rejectedBallots: 0,
          idempotencyKey: `ge2024-expand-final:${row.station.id}`,
          voteEntries: { create: row.contestants.map((contestant, index) => ({ contestCandidateId: contestant.id, votesReceived: row.votes[index] })) },
        },
      });
      await tx.stationCountingState.update({
        where: { organizationId_contestId_pollingStationId: { organizationId: PTI_ID, contestId: row.seat.contestId, pollingStationId: row.station.id } },
        data: { status: "COMPLETED", completedAt: new Date(), completedByUserId: submittingUserId, completedSubmissionId: provisional.id, completedVersion: provisional.version },
      });
      await tx.auditLog.create({
        data: {
          userId: row.seat.candidateId,
          organizationId: PTI_ID,
          action: "STATION_COMPLETE_RESULT_ACCEPTED",
          entityType: "ResultSubmission",
          entityId: finalResult.id,
          metadata: { contestId: row.seat.contestId, pollingStationId: row.station.id, officialCertification: false, simulation: true },
        },
      });
    }
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 180000 });
  return "inserted";
}

async function report() {
  const contests = await prisma.electionContest.findMany({
    where: { constituency: { electionId: ELECTION_ID } },
    include: {
      constituency: { include: { pollingStations: true } },
      candidates: { where: { managedByOrganizationId: PTI_ID, rosterStatus: "ACTIVE" } },
      contestRegistrations: true,
    },
  });
  const submissions = await prisma.resultSubmission.findMany({
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } }, isLatestAccepted: true },
    include: { voteEntries: true },
  });
  const counting = await prisma.stationCountingState.findMany({
    where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } },
  });
  const finals = new Map(submissions.filter((row) => row.reportKind === "STATION_COMPLETE_RESULT").map((row) => [row.pollingStationId, row]));
  const provisional = new Map(submissions.filter((row) => row.reportKind === "PARTY_REPORTED_CANDIDATE_VOTES").map((row) => [row.pollingStationId, row]));
  const tiles = [];
  for (const contest of contests) {
    const stations = [];
    for (const station of contest.constituency.pollingStations) {
      const chosen = finals.get(station.id) || provisional.get(station.id);
      if (!chosen) continue;
      stations.push({
        verificationStatus: chosen.verificationStatus,
        entries: chosen.voteEntries.map((entry) => ({ contestantId: entry.contestCandidateId, votes: entry.votesReceived })),
      });
    }
    const own = contest.candidates.find((row) => row.affiliation === "OWN_PARTY");
    const tile = constituencyTile(own.id, stations);
    tiles.push({ contestId: contest.id, constituencyCode: contest.constituency.code, electionTypeId: null, electionTypeName: null, stationsReported: stations.length, totalStations: contest.constituency.pollingStations.length, tileStanding: tile.standing });
  }
  const overview = overviewTotals(tiles);
  const expansionCodes = new Set(SEATS.map((seat) => seat.code));
  const expansionOverview = overviewTotals(tiles.filter((row) => expansionCodes.has(row.constituencyCode)));
  const agents = await prisma.user.count({ where: { organizationId: PTI_ID, role: "POLLING_AGENT", status: "ACTIVE" } });
  const assigned = await prisma.pollingAgentAssignment.count({ where: { organizationId: PTI_ID, status: "ACTIVE", contest: { constituency: { electionId: ELECTION_ID } } } });
  const unassigned = await prisma.user.count({ where: { organizationId: PTI_ID, role: "POLLING_AGENT", status: "ACTIVE", agentAssignments: { none: {} } } });
  const faizan = await prisma.user.findUnique({ where: { email: FAIZAN_EMAIL }, select: { status: true, role: true } });
  const activeCandidates = await prisma.user.count({ where: { organizationId: PTI_ID, role: "CANDIDATE", status: "ACTIVE" } });
  const rosters = await prisma.contestantRoster.groupBy({ by: ["status"], where: { organizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } }, _count: true });
  const ballotEntries = await prisma.contestCandidate.count({ where: { managedByOrganizationId: PTI_ID, contest: { constituency: { electionId: ELECTION_ID } } } });
  const evidence = await prisma.resultEvidence.count({ where: { submission: { contest: { constituency: { electionId: ELECTION_ID } } } } });
  const verified = submissions.filter((row) => row.verificationStatus !== "PENDING_REVIEW" || row.evidenceStatus !== "EVIDENCE_PENDING").length;
  return {
    constituencies: contests.length,
    pollingStations: contests.reduce((sum, contest) => sum + contest.constituency.pollingStations.length, 0),
    activePtiCandidates: activeCandidates,
    faizanShahid: faizan,
    candidateAssignments: contests.reduce((sum, contest) => sum + contest.contestRegistrations.length, 0),
    ballotLists: rosters,
    ballotEntries,
    pollingAgents: agents,
    assignedAgents: assigned,
    unassignedAgents: unassigned,
    counting: {
      completed: counting.filter((row) => row.status === "COMPLETED").length,
      inProgress: counting.filter((row) => row.status === "IN_PROGRESS").length,
    },
    evidenceFiles: evidence,
    nonPendingVerification: verified,
    expansionOverview,
    electionOverview: overview,
  };
}

async function writePeopleCsv() {
  const candidates = await prisma.user.findMany({
    where: { email: { in: CANDIDATES.map((row) => row.email) } },
    include: { candidateProfile: { include: { contestRegistrations: { include: { contest: { include: { constituency: true } } } } } } },
    orderBy: { fullName: "asc" },
  });
  writeCsv("GE-2024-Expansion-Candidates.csv", ["full_name", "username", "email", "status", "constituencies"], candidates.map((user) => ({
    full_name: user.fullName,
    username: user.username,
    email: user.email,
    status: user.status,
    constituencies: user.candidateProfile.contestRegistrations.map((row) => row.contest.constituency.code).sort().join(" "),
  })));
  const agentEmails = Object.values(AGENT_POOLS).flat().map(emailFor);
  const agents = await prisma.user.findMany({
    where: { email: { in: agentEmails } },
    include: { agentAssignments: { include: { pollingStation: true, contest: { include: { constituency: true } } } } },
    orderBy: { fullName: "asc" },
  });
  const requests = await prisma.agentRegistrationRequest.findMany({
    where: { email: { in: agentEmails }, organizationId: PTI_ID },
    include: { contest: { include: { constituency: true } } },
  });
  const requestByEmail = new Map(requests.map((request) => [request.email, request]));
  writeCsv("GE-2024-Expansion-Polling-Agents.csv", ["full_name", "username", "email", "status", "constituency", "station_number", "station_name", "assignment_status"], agents.map((user) => {
    const assignment = user.agentAssignments[0];
    const request = requestByEmail.get(user.email);
    return {
      full_name: user.fullName,
      username: user.username,
      email: user.email,
      status: user.status,
      constituency: assignment?.contest.constituency.code || request?.contest.constituency.code || "",
      station_number: assignment?.pollingStation.stationNumber || "",
      station_name: assignment?.pollingStation.name || "",
      assignment_status: assignment ? "Assigned" : "Unassigned",
    };
  }));
}

const stations = buildStations();
validateMaster(stations);
writeMasterCsv(stations);

try {
  const before = await footprint();
  const faizanBefore = before.users.find((user) => user.email === FAIZAN_EMAIL);
  if (!faizanBefore || faizanBefore.status !== "INVITED") fail("Faizan Shahid's invited account was not found unchanged.");
  const seatMode = await insertSeats(stations);
  const candidateMode = await insertCandidates();
  const ballotMode = await insertBallots();
  const seatRows = await loadNewSeats();
  const agentPlan = planAgents(seatRows);
  const agentMode = await insertAgents(agentPlan);
  const resultPlan = buildResultPlan(seatRows);
  const resultMode = await insertResults(resultPlan);
  const after = await footprint();
  assertUntouched(before, after, "Expansion");
  if (after.evidence !== before.evidence) fail("Form-45 evidence changed.");
  await writePeopleCsv();
  const summary = await report();
  const passwordOk = await argon2.verify((await prisma.user.findUnique({ where: { email: CANDIDATES[0].email } })).passwordHash, PASSWORD);
  if (!passwordOk) fail("Stored candidate password hash does not match.");
  console.log(JSON.stringify({ seatMode, candidateMode, ballotMode, agentMode, resultMode, summary }, null, 2));
} finally {
  await prisma.$disconnect();
}

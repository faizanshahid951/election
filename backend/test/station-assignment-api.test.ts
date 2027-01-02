import axios from "axios";

import { requireIsolatedApi } from "./helpers/refuse-working";
const baseURL = requireIsolatedApi();

function message(error: { response?: { data?: { message?: string | string[] } } }) {
  const value = error.response?.data?.message;
  return Array.isArray(value) ? value.join(" ") : value || "";
}

async function main() {
  const login = await axios.post(
    `${baseURL}/auth/login`,
    { emailOrPhone: process.env.SUPER_ADMIN_EMAIL, password: process.env.SUPER_ADMIN_PASSWORD },
    { validateStatus: () => true },
  );
  if (login.status !== 200 || !login.data.accessToken) {
    console.log("login failed", login.status);
    process.exit(1);
  }
  const headers = { Authorization: `Bearer ${login.data.accessToken}` };
  const contests = await axios.get(`${baseURL}/polling/contests`, { headers });
  const contest = contests.data.find(
    (row: { constituency?: { province?: string; district?: string; electionType?: { id?: string } } }) =>
      row.constituency?.province && row.constituency?.district && row.constituency?.electionType?.id,
  );
  if (!contest) {
    console.log("no contest available");
    process.exit(1);
  }
  const seat = contest.constituency;
  const other = contests.data.find(
    (row: { constituency: { id: string } }) => row.constituency.id !== seat.id,
  );
  const workspace = await axios.get(`${baseURL}/polling/contests/${contest.id}`, { headers });
  const allocated = (workspace.data.stations || []).reduce(
    (sum: number, row: { registeredVoters?: number }) => sum + (row.registeredVoters || 0),
    0,
  );
  const body = {
    stationNumber: `CAP-CHECK-${Date.now()}`,
    name: "Capacity check",
    province: seat.province,
    district: seat.district,
    area: "Block",
    fullAddress: "Capacity Road",
    electionId: seat.election.id,
    electionTypeId: seat.electionType.id,
    constituencyId: seat.id,
  };
  const mismatch = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/stations`,
    { ...body, constituencyId: other?.constituency.id || seat.id, electionTypeId: other?.constituency.electionType?.id || "00000000-0000-4000-8000-000000000000" },
    { headers, validateStatus: () => true },
  );
  console.log("mismatch", mismatch.status, message({ response: mismatch }));
  const province = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/stations`,
    { ...body, province: seat.province === "Punjab" ? "Sindh" : "Punjab" },
    { headers, validateStatus: () => true },
  );
  console.log("province", province.status, message({ response: province }));
  const district = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/stations`,
    { ...body, district: "Not A District" },
    { headers, validateStatus: () => true },
  );
  console.log("district", district.status, message({ response: district }));
  const over = Math.min(2147483647, Math.max(allocated, seat.registeredVoters) + 1);
  const capacity = await axios.post(
    `${baseURL}/polling/contests/${contest.id}/stations`,
    { ...body, registeredVoters: over },
    { headers, validateStatus: () => true },
  );
  console.log("capacity", capacity.status, message({ response: capacity }), "allocated", allocated, "total", seat.registeredVoters);
  const existing = (workspace.data.stations || [])[0];
  if (existing) {
    const duplicate = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/stations`,
      { ...body, stationNumber: existing.stationNumber, name: `${existing.name} changed` },
      { headers, validateStatus: () => true },
    );
    console.log("duplicate", duplicate.status, message({ response: duplicate }));
  }
  if (other) {
    const sameNumber = await axios.post(
      `${baseURL}/polling/contests/${contest.id}/stations`,
      {
        ...body,
        stationNumber: existing?.stationNumber || body.stationNumber,
        constituencyId: other.constituency.id,
        electionId: other.constituency.election.id,
        electionTypeId: other.constituency.electionType.id,
      },
      { headers, validateStatus: () => true },
    );
    console.log("same number other halqa via wrong contest", sameNumber.status, message({ response: sameNumber }));
  }
  const failed = [mismatch, province, district, capacity].some((result) => result.status !== 400);
  if (failed) process.exit(1);
  console.log("station assignment api checks passed");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

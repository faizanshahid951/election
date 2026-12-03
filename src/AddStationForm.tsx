import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "./api";
import {
  closedElection,
  constituencyOptions,
  contestForSelection,
  districtsForProvince,
  electionOptions,
  typeOptions,
  type StationContestOption,
} from "./stationFormOptions";

type FieldErrors = Partial<Record<string, string>>;

export function AddStationForm({
  contests,
  preset,
  busy,
  error,
  onSubmit,
}: {
  contests: StationContestOption[];
  preset: StationContestOption;
  busy: boolean;
  error: string;
  onSubmit: (contestId: string, data: Record<string, string | number>) => void;
}) {
  const [electionId, setElectionId] = useState(preset.constituency.election.id);
  const [typeId, setTypeId] = useState(preset.constituency.electionType?.id || "");
  const [constituencyId, setConstituencyId] = useState(preset.constituency.id);
  const [stationNumber, setStationNumber] = useState("");
  const [name, setName] = useState("");
  const [fullAddress, setFullAddress] = useState("");
  const [district, setDistrict] = useState(preset.constituency.district || "");
  const [tehsil, setTehsil] = useState("");
  const [area, setArea] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [registeredVoters, setRegisteredVoters] = useState("");
  const [allocated, setAllocated] = useState<number | null>(null);
  const [capacityError, setCapacityError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const elections = useMemo(() => electionOptions(contests), [contests]);
  const types = useMemo(() => typeOptions(contests, electionId), [contests, electionId]);
  const seats = useMemo(() => constituencyOptions(contests, electionId, typeId), [contests, electionId, typeId]);
  const selected = contestForSelection(contests, electionId, typeId, constituencyId, preset.id);
  const province = selected?.constituency.province || "";
  const districts = useMemo(
    () => districtsForProvince(contests, province, selected?.constituency.district || ""),
    [contests, province, selected?.constituency.district],
  );
  const total = selected?.constituency.registeredVoters ?? null;
  const remaining = total === null || allocated === null ? null : total - allocated;

  useEffect(() => {
    if (!selected) {
      setAllocated(null);
      setCapacityError("");
      return;
    }
    let live = true;
    setAllocated(null);
    setCapacityError("");
    api
      .get(`/polling/contests/${selected.id}`)
      .then((data) => {
        if (!live) return;
        const sum = (data.stations || []).reduce((count: number, row: { registeredVoters?: number }) => count + (row.registeredVoters || 0), 0);
        setAllocated(sum);
      })
      .catch((reason: Error) => {
        if (live) setCapacityError(reason.message || "Could not load voter capacity.");
      });
    return () => {
      live = false;
    };
  }, [selected?.id]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: FieldErrors = {};
    if (!electionId) next.electionId = "Election is required.";
    if (!typeId) next.electionTypeId = "Election type is required.";
    if (!constituencyId) next.constituencyId = "Constituency is required.";
    if (electionId && typeId && constituencyId && !selected) next.constituencyId = "The election, election type, and constituency do not match.";
    if (selected && closedElection(selected.constituency.election.status)) next.electionId = "This election is closed.";
    if (!stationNumber.trim()) next.stationNumber = "Station number is required.";
    if (!name.trim()) next.name = "Station name is required.";
    if (!fullAddress.trim()) next.fullAddress = "Full address is required.";
    if (!province) next.province = "Select a constituency to fill the province.";
    if (!district.trim()) next.district = "District is required.";
    else if (!districts.includes(district.trim())) next.district = "Choose a district in this province.";
    if (!area.trim()) next.area = "Area is required.";
    let latitudeValue: number | undefined;
    let longitudeValue: number | undefined;
    if (latitude.trim()) {
      latitudeValue = Number(latitude);
      if (!Number.isFinite(latitudeValue) || latitudeValue < -90 || latitudeValue > 90) next.latitude = "Enter a latitude between -90 and 90.";
    }
    if (longitude.trim()) {
      longitudeValue = Number(longitude);
      if (!Number.isFinite(longitudeValue) || longitudeValue < -180 || longitudeValue > 180) next.longitude = "Enter a longitude between -180 and 180.";
    }
    let voters = 0;
    if (registeredVoters.trim()) {
      if (!/^\d+$/.test(registeredVoters.trim())) next.registeredVoters = "Registered voters must be a whole number of zero or more.";
      else voters = Number(registeredVoters.trim());
    }
    if (selected && allocated !== null && voters + allocated > selected.constituency.registeredVoters) {
      next.registeredVoters = `Polling station registered voters (${voters + allocated}) cannot exceed this constituency's registered voters (${selected.constituency.registeredVoters}).`;
    } else if (registeredVoters.trim() && allocated === null) {
      next.registeredVoters = capacityError || "Voter capacity is still loading.";
    }
    setFieldErrors(next);
    if (Object.keys(next).length || !selected) return;
    const data: Record<string, string | number> = {
      electionId,
      electionTypeId: typeId,
      constituencyId,
      stationNumber: stationNumber.trim(),
      name: name.trim(),
      fullAddress: fullAddress.trim(),
      province,
      district: district.trim(),
      area: area.trim(),
    };
    if (tehsil.trim()) data.tehsil = tehsil.trim();
    if (latitudeValue !== undefined) data.latitude = latitudeValue;
    if (longitudeValue !== undefined) data.longitude = longitudeValue;
    if (registeredVoters.trim()) data.registeredVoters = voters;
    onSubmit(selected.id, data);
  }

  return (
    <form className="agent-drawer-form election-drawer-form sa-station-form is-create" noValidate onSubmit={submit}>
      <div className="sa-station-fields">
        <label>
          <span>Election <abbr title="Required">*</abbr></span>
          <select
            required
            value={electionId}
            aria-invalid={Boolean(fieldErrors.electionId)}
            onChange={(event) => {
              setElectionId(event.target.value);
              setTypeId("");
              setConstituencyId("");
              setDistrict("");
              setAllocated(null);
            }}
          >
            <option value="">Select an election</option>
            {elections.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
          {fieldErrors.electionId ? <span className="field-error">{fieldErrors.electionId}</span> : null}
        </label>
        <label>
          <span>Election type <abbr title="Required">*</abbr></span>
          <select
            required
            value={typeId}
            disabled={!electionId}
            aria-invalid={Boolean(fieldErrors.electionTypeId)}
            onChange={(event) => {
              setTypeId(event.target.value);
              setConstituencyId("");
              setDistrict("");
              setAllocated(null);
            }}
          >
            <option value="">Select an election type</option>
            {types.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
          {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
        </label>
        <label>
          <span>Constituency / Halqa <abbr title="Required">*</abbr></span>
          <select
            required
            value={constituencyId}
            disabled={!typeId}
            aria-invalid={Boolean(fieldErrors.constituencyId)}
            onChange={(event) => {
              const nextId = event.target.value;
              setConstituencyId(nextId);
              setAllocated(null);
              const seat = contestForSelection(contests, electionId, typeId, nextId, preset.id);
              setDistrict(seat?.constituency.district || "");
            }}
          >
            <option value="">Select a constituency</option>
            {seats.map((row) => (
              <option key={row.constituency.id} value={row.constituency.id}>
                {row.constituency.code} · {row.constituency.name}
              </option>
            ))}
          </select>
          {fieldErrors.constituencyId ? <span className="field-error">{fieldErrors.constituencyId}</span> : null}
        </label>
        <label>
          <span>Station number <abbr title="Required">*</abbr></span>
          <input required value={stationNumber} aria-invalid={Boolean(fieldErrors.stationNumber)} onChange={(event) => setStationNumber(event.target.value)} />
          {fieldErrors.stationNumber ? <span className="field-error">{fieldErrors.stationNumber}</span> : null}
        </label>
        <label>
          <span>Station name <abbr title="Required">*</abbr></span>
          <input required value={name} aria-invalid={Boolean(fieldErrors.name)} onChange={(event) => setName(event.target.value)} />
          {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
        </label>
        <label>
          <span>Full address <abbr title="Required">*</abbr></span>
          <input required value={fullAddress} aria-invalid={Boolean(fieldErrors.fullAddress)} onChange={(event) => setFullAddress(event.target.value)} />
          {fieldErrors.fullAddress ? <span className="field-error">{fieldErrors.fullAddress}</span> : null}
        </label>
        <label>
          <span>Province <abbr title="Required">*</abbr></span>
          <input value={province} readOnly aria-invalid={Boolean(fieldErrors.province)} />
          {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
        </label>
        <label>
          <span>District <abbr title="Required">*</abbr></span>
          <select
            required
            value={district}
            disabled={!selected}
            aria-invalid={Boolean(fieldErrors.district)}
            onChange={(event) => setDistrict(event.target.value)}
          >
            <option value="">Select a district</option>
            {districts.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
        </label>
        <label>
          Tehsil
          <input value={tehsil} onChange={(event) => setTehsil(event.target.value)} />
        </label>
        <label>
          <span>Area <abbr title="Required">*</abbr></span>
          <input required value={area} aria-invalid={Boolean(fieldErrors.area)} onChange={(event) => setArea(event.target.value)} />
          {fieldErrors.area ? <span className="field-error">{fieldErrors.area}</span> : null}
        </label>
        <label>
          Latitude
          <input inputMode="decimal" value={latitude} aria-invalid={Boolean(fieldErrors.latitude)} onChange={(event) => setLatitude(event.target.value)} />
          {fieldErrors.latitude ? <span className="field-error">{fieldErrors.latitude}</span> : null}
        </label>
        <label>
          Longitude
          <input inputMode="decimal" value={longitude} aria-invalid={Boolean(fieldErrors.longitude)} onChange={(event) => setLongitude(event.target.value)} />
          {fieldErrors.longitude ? <span className="field-error">{fieldErrors.longitude}</span> : null}
        </label>
        <label>
          Registered voters
          <input inputMode="numeric" value={registeredVoters} aria-invalid={Boolean(fieldErrors.registeredVoters)} onChange={(event) => setRegisteredVoters(event.target.value)} />
          {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
        </label>
        <aside className="sa-voter-capacity" aria-live="polite">
          <p>
            <span>Total Constituency Registered Voters</span>
            <strong>{total === null ? "—" : total.toLocaleString()}</strong>
          </p>
          <p>
            <span>Already Allocated Voters</span>
            <strong>{allocated === null ? "—" : allocated.toLocaleString()}</strong>
          </p>
          <p>
            <span>Remaining Voter Capacity</span>
            <strong>{remaining === null ? "—" : remaining.toLocaleString()}</strong>
          </p>
          {capacityError ? <span className="field-error">{capacityError}</span> : null}
        </aside>
      </div>
      <div className="election-drawer-actions">
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button disabled={busy} className="button primary">
          Save
        </button>
      </div>
    </form>
  );
}

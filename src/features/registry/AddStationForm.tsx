import { useEffect, useMemo, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import {
  closedElection,
  constituencyOptions,
  contestForSelection,
  districtsForProvince,
  electionOptions,
  typeOptions,
  type StationContestOption,
} from "./stationFormOptions";
import { useShell } from "../../app/layout/shellContext";
import { stationText } from "./stationLabels";
import { fill } from "../../shared/language/sharedLabels";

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
  const { language } = useShell();
  const text = stationText(language);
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
        if (live) setCapacityError(reason.message || text.capacityFailed);
      });
    return () => {
      live = false;
    };
  }, [selected?.id]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: FieldErrors = {};
    if (!electionId) next.electionId = text.electionRequired;
    if (!typeId) next.electionTypeId = text.assemblyRequired;
    if (!constituencyId) next.constituencyId = text.constituencyRequired;
    if (electionId && typeId && constituencyId && !selected) next.constituencyId = text.mismatch;
    if (selected && closedElection(selected.constituency.election.status)) next.electionId = text.closed;
    if (!stationNumber.trim()) next.stationNumber = text.numberRequired;
    if (!name.trim()) next.name = text.nameRequired;
    if (!fullAddress.trim()) next.fullAddress = text.addressRequired;
    if (!province) next.province = text.provinceFromSeat;
    if (!district.trim()) next.district = text.districtRequired;
    else if (!districts.includes(district.trim())) next.district = text.districtInProvince;
    if (!area.trim()) next.area = text.areaRequired;
    let latitudeValue: number | undefined;
    let longitudeValue: number | undefined;
    if (latitude.trim()) {
      latitudeValue = Number(latitude);
      if (!Number.isFinite(latitudeValue) || latitudeValue < -90 || latitudeValue > 90) next.latitude = text.latitudeRange;
    }
    if (longitude.trim()) {
      longitudeValue = Number(longitude);
      if (!Number.isFinite(longitudeValue) || longitudeValue < -180 || longitudeValue > 180) next.longitude = text.longitudeRange;
    }
    let voters = 0;
    if (registeredVoters.trim()) {
      if (!/^\d+$/.test(registeredVoters.trim())) next.registeredVoters = text.votersWhole;
      else voters = Number(registeredVoters.trim());
    }
    if (selected && allocated !== null && voters + allocated > selected.constituency.registeredVoters) {
      next.registeredVoters = fill(text.capacityExceeded, { sum: voters + allocated, cap: selected.constituency.registeredVoters });
    } else if (registeredVoters.trim() && allocated === null) {
      next.registeredVoters = capacityError || text.capacityLoading;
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
          <span>{text.election} <abbr title={text.required}>*</abbr></span>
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
            <option value="">{text.selectElection}</option>
            {elections.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title}
              </option>
            ))}
          </select>
          {fieldErrors.electionId ? <span className="field-error">{fieldErrors.electionId}</span> : null}
        </label>
        <label>
          <span>{text.assembly} <abbr title={text.required}>*</abbr></span>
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
            <option value="">{text.selectAssembly}</option>
            {types.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
          {fieldErrors.electionTypeId ? <span className="field-error">{fieldErrors.electionTypeId}</span> : null}
        </label>
        <label>
          <span>{text.constituencyHalqa} <abbr title={text.required}>*</abbr></span>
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
            <option value="">{text.selectConstituency}</option>
            {seats.map((row) => (
              <option key={row.constituency.id} value={row.constituency.id}>
                {row.constituency.code} · {row.constituency.name}
              </option>
            ))}
          </select>
          {fieldErrors.constituencyId ? <span className="field-error">{fieldErrors.constituencyId}</span> : null}
        </label>
        <label>
          <span>{text.stationNumber} <abbr title={text.required}>*</abbr></span>
          <input required value={stationNumber} aria-invalid={Boolean(fieldErrors.stationNumber)} onChange={(event) => setStationNumber(event.target.value)} />
          {fieldErrors.stationNumber ? <span className="field-error">{fieldErrors.stationNumber}</span> : null}
        </label>
        <label>
          <span>{text.stationName} <abbr title={text.required}>*</abbr></span>
          <input required value={name} aria-invalid={Boolean(fieldErrors.name)} onChange={(event) => setName(event.target.value)} />
          {fieldErrors.name ? <span className="field-error">{fieldErrors.name}</span> : null}
        </label>
        <label>
          <span>{text.fullAddress} <abbr title={text.required}>*</abbr></span>
          <input required value={fullAddress} aria-invalid={Boolean(fieldErrors.fullAddress)} onChange={(event) => setFullAddress(event.target.value)} />
          {fieldErrors.fullAddress ? <span className="field-error">{fieldErrors.fullAddress}</span> : null}
        </label>
        <label>
          <span>{text.provincePlain} <abbr title={text.required}>*</abbr></span>
          <input value={province} readOnly dir="ltr" aria-invalid={Boolean(fieldErrors.province)} />
          {fieldErrors.province ? <span className="field-error">{fieldErrors.province}</span> : null}
        </label>
        <label>
          <span>{text.district} <abbr title={text.required}>*</abbr></span>
          <select
            required
            value={district}
            disabled={!selected}
            aria-invalid={Boolean(fieldErrors.district)}
            onChange={(event) => setDistrict(event.target.value)}
          >
            <option value="">{text.selectDistrict}</option>
            {districts.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          {fieldErrors.district ? <span className="field-error">{fieldErrors.district}</span> : null}
        </label>
        <label>
          {text.tehsil}
          <input value={tehsil} onChange={(event) => setTehsil(event.target.value)} />
        </label>
        <label>
          <span>{text.area} <abbr title={text.required}>*</abbr></span>
          <input required value={area} aria-invalid={Boolean(fieldErrors.area)} onChange={(event) => setArea(event.target.value)} />
          {fieldErrors.area ? <span className="field-error">{fieldErrors.area}</span> : null}
        </label>
        <label>
          {text.latitude}
          <input inputMode="decimal" value={latitude} aria-invalid={Boolean(fieldErrors.latitude)} onChange={(event) => setLatitude(event.target.value)} />
          {fieldErrors.latitude ? <span className="field-error">{fieldErrors.latitude}</span> : null}
        </label>
        <label>
          {text.longitude}
          <input inputMode="decimal" value={longitude} aria-invalid={Boolean(fieldErrors.longitude)} onChange={(event) => setLongitude(event.target.value)} />
          {fieldErrors.longitude ? <span className="field-error">{fieldErrors.longitude}</span> : null}
        </label>
        <label>
          {text.registeredVoters}
          <input inputMode="numeric" value={registeredVoters} aria-invalid={Boolean(fieldErrors.registeredVoters)} onChange={(event) => setRegisteredVoters(event.target.value)} />
          {fieldErrors.registeredVoters ? <span className="field-error">{fieldErrors.registeredVoters}</span> : null}
        </label>
        <aside className="sa-voter-capacity" aria-live="polite">
          <p>
            <span>{text.totalRoll}</span>
            <strong dir="ltr">{total === null ? "—" : total.toLocaleString()}</strong>
          </p>
          <p>
            <span>{text.allocated}</span>
            <strong dir="ltr">{allocated === null ? "—" : allocated.toLocaleString()}</strong>
          </p>
          <p>
            <span>{text.remaining}</span>
            <strong dir="ltr">{remaining === null ? "—" : remaining.toLocaleString()}</strong>
          </p>
          {capacityError ? <span className="field-error">{capacityError}</span> : null}
        </aside>
      </div>
      <div className="election-drawer-actions">
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        <button disabled={busy} className="button primary">
          {text.save}
        </button>
      </div>
    </form>
  );
}

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api } from "../../shared/api/api";
import { useShell } from "../../app/layout/shellContext";
import { candidateText } from "./candidateLabels";
import { fill } from "../../shared/language/sharedLabels";

type ElectionTypeOption = { id: string; name: string; active?: boolean };
type ElectionOption = {
  id: string;
  title: string;
  status: string;
  types?: ElectionTypeOption[];
  assemblies?: { id: string; code: string; name: string }[];
};
type ContestOption = {
  id: string;
  contestTitle: string;
  constituency: {
    id: string;
    code: string;
    name: string;
    electionType?: { id: string; name: string } | null;
    election?: { status: string };
  };
};

const AUTHORIZED = new Set(["SCHEDULED", "POLLING_ACTIVE"]);

function readItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === "object" && Array.isArray((payload as { items?: unknown }).items)) {
    return (payload as { items: T[] }).items;
  }
  return [];
}

export type CandidateEditSeat = {
  contestId: string;
  constituencyId: string;
  code: string;
  name: string;
  electionId: string;
  electionTitle: string;
  electionTypeId: string;
  electionTypeName: string;
  lockedReason?: string | null;
};

export type CandidateEditTarget = {
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  seats: CandidateEditSeat[];
};

function constituencyLabel(row: ContestOption, rows: ContestOption[]) {
  const seat = `${row.constituency.code} · ${row.constituency.name}`;
  const shared = rows.filter((item) => item.constituency.id === row.constituency.id).length > 1;
  const title = row.contestTitle?.trim();
  return shared && title ? `${seat} · ${title}` : seat;
}

function matches(query: string, label: string) {
  const needle = query.trim().toLowerCase();
  return !needle || label.toLowerCase().includes(needle);
}

export function AddCandidateForm({
  notify,
  onCreated,
  onBusyChange,
  candidate,
}: {
  notify: (msg: string) => void;
  onCreated?: () => void;
  onBusyChange?: (busy: boolean) => void;
  candidate?: CandidateEditTarget;
}) {
  const { language } = useShell();
  const text = candidateText(language);
  const editing = Boolean(candidate);
  const [fullName, setFullName] = useState(candidate?.fullName || "");
  const [email, setEmail] = useState(candidate?.email || "");
  const [phone, setPhone] = useState(candidate?.phone || "");
  const [electionId, setElectionId] = useState(candidate?.seats[0]?.electionId || "");
  const [typeIds, setTypeIds] = useState<string[]>([]);
  const [contestIds, setContestIds] = useState<string[]>([]);
  const [typeQuery, setTypeQuery] = useState("");
  const [seatQuery, setSeatQuery] = useState("");
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [contests, setContests] = useState<ContestOption[]>([]);
  const [occupied, setOccupied] = useState<{ constituencyId: string; candidateUserId: string | null; candidateName: string }[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loadingContests, setLoadingContests] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [invalidField, setInvalidField] = useState("");

  useEffect(() => {
    onBusyChange?.(submitting);
  }, [onBusyChange, submitting]);

  useEffect(() => {
    let live = true;
    setLoadingOptions(true);
    api
      .get("/elections?limit=100")
      .then((res) => {
        if (!live) return;
        const items = readItems<ElectionOption>(res);
        setElections(items.filter((row) => AUTHORIZED.has(row.status)));
      })
      .catch((err: Error) => {
        if (live) setError(err.message || text.electionsFailed);
      })
      .finally(() => {
        if (live) setLoadingOptions(false);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    setTypeIds([]);
    setContestIds([]);
    setTypeQuery("");
    setSeatQuery("");
    setContests([]);
    setOccupied([]);
    if (!electionId) return;
    let live = true;
    setLoadingContests(true);
    const load = async () => {
      const items: ContestOption[] = [];
      let page = 1;
      let total = 0;
      do {
        const res = await api.get(`/contests?electionId=${encodeURIComponent(electionId)}&limit=100&page=${page}`);
        const batch = readItems<ContestOption>(res);
        total = Number((res as { total?: number } | null)?.total) || batch.length;
        items.push(...batch);
        page += 1;
        if (!batch.length) break;
      } while (items.length < total);
      const taken = await api.get(`/party/candidates/occupied-constituencies?electionId=${encodeURIComponent(electionId)}`);
      if (live) {
        setContests(items);
        setOccupied(Array.isArray(taken) ? taken : []);
      }
    };
    load()
      .catch((err: Error) => {
        if (live) setError(err.message || text.constituenciesFailed);
      })
      .finally(() => {
        if (live) setLoadingContests(false);
      });
    return () => {
      live = false;
    };
  }, [electionId]);

  const occupiedByConstituency = useMemo(() => {
    const names = new Map<string, string[]>();
    for (const row of occupied) {
      if (row.candidateUserId && row.candidateUserId === candidate?.userId) continue;
      const list = names.get(row.constituencyId) || [];
      if (!list.includes(row.candidateName)) list.push(row.candidateName);
      names.set(row.constituencyId, list);
    }
    return names;
  }, [candidate?.userId, occupied]);

  const lockedContestIds = useMemo(
    () => new Set((candidate?.seats || []).filter((seat) => seat.lockedReason).map((seat) => seat.contestId)),
    [candidate],
  );

  const appliedElection = useRef("");
  useEffect(() => {
    if (!candidate || !electionId || loadingContests) return;
    if (appliedElection.current === electionId) return;
    const seats = candidate.seats.filter((seat) => seat.electionId === electionId);
    if (!contests.length && seats.length) return;
    const known = new Set(contests.map((row) => row.id));
    setTypeIds([...new Set(seats.map((seat) => seat.electionTypeId).filter(Boolean))]);
    setContestIds(seats.map((seat) => seat.contestId).filter((id) => known.has(id) || lockedContestIds.has(id)));
    appliedElection.current = electionId;
  }, [candidate, contests, electionId, loadingContests, lockedContestIds]);

  const electionOptions = useMemo(() => {
    const options = [...elections];
    for (const seat of candidate?.seats || []) {
      if (!options.some((row) => row.id === seat.electionId)) {
        options.push({ id: seat.electionId, title: seat.electionTitle, status: "SCHEDULED" });
      }
    }
    return options;
  }, [candidate, elections]);

  const electionTypes = useMemo(() => {
    const selected = electionOptions.find((row) => row.id === electionId);
    const assemblyNames = new Set((selected?.assemblies || []).map((item) => item.name));
    const listed = assemblyNames.size ? (selected?.types || []).filter((type) => assemblyNames.has(type.name)) : selected?.types || [];
    const catalog = new Map(listed.map((type) => [type.id, type]));
    for (const row of contests) {
      const type = row.constituency.electionType;
      if (type && !catalog.has(type.id)) catalog.set(type.id, type);
    }
    for (const seat of candidate?.seats || []) {
      if (seat.electionId === electionId && seat.electionTypeId && !catalog.has(seat.electionTypeId)) {
        catalog.set(seat.electionTypeId, { id: seat.electionTypeId, name: seat.electionTypeName || text.assembly });
      }
    }
    return [...catalog.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [candidate, contests, electionId, electionOptions]);

  const selectedTypes = electionTypes.filter((type) => typeIds.includes(type.id));
  const visibleTypes = electionTypes.filter((type) => matches(typeQuery, type.name));
  const selectedContests = contests.filter((row) => contestIds.includes(row.id));
  const electionTitle = electionOptions.find((row) => row.id === electionId)?.title || "";

  function toggleType(id: string) {
    const typeLocked = (candidate?.seats || []).some(
      (seat) => seat.electionId === electionId && seat.electionTypeId === id && seat.lockedReason,
    );
    setTypeIds((current) => {
      if (current.includes(id) && typeLocked) return current;
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
      setContestIds((selected) =>
        selected.filter((contestId) => {
          if (lockedContestIds.has(contestId)) return true;
          const row = contests.find((item) => item.id === contestId);
          return Boolean(row?.constituency.electionType?.id && next.includes(row.constituency.electionType.id));
        }),
      );
      return next;
    });
  }

  function toggleContest(id: string) {
    if (lockedContestIds.has(id)) return;
    const row = contests.find((item) => item.id === id);
    if (row && occupiedByConstituency.has(row.constituency.id)) return;
    setContestIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  function validate() {
    if (!fullName.trim()) return { field: "fullName", message: text.nameRequired };
    if (!email.trim()) return { field: "email", message: text.emailRequired };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return { field: "email", message: text.emailInvalid };
    if (!electionId) return { field: "election", message: text.electionRequired };
    if (!typeIds.length) return { field: "assemblies", message: text.assemblyRequired };
    if (!contestIds.length) return { field: "constituencies", message: text.constituencyRequired };
    return null;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validate();
    setFieldError(problem?.message || "");
    setInvalidField(problem?.field || "");
    setError("");
    if (problem) {
      const target = document.getElementById(`candidate-${problem.field}`);
      target?.focus();
      return;
    }
    try {
      setSubmitting(true);
      const retained = (candidate?.seats || []).filter(
        (seat) => seat.electionId === electionId && seat.lockedReason && !selectedContests.some((row) => row.id === seat.contestId),
      );
      const constituencies = [
        ...selectedContests.map((row) => ({
          constituencyId: row.constituency.id,
          electionTypeId: row.constituency.electionType?.id,
        })),
        ...retained.map((seat) => ({
          constituencyId: seat.constituencyId,
          electionTypeId: seat.electionTypeId,
        })),
      ];
      const res = editing
        ? await api.patch(`/party/candidates/${candidate?.userId}`, {
            fullName: fullName.trim(),
            phone: phone.trim() || undefined,
            electionId,
            constituencies,
          })
        : await api.post("/party/candidates", {
            fullName: fullName.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.trim() || undefined,
            electionId,
            constituencies,
          });
      notify(res.message || (editing ? text.updated : text.saved));
      if (!editing) {
        setFullName("");
        setEmail("");
        setPhone("");
        setContestIds([]);
      }
      onCreated?.();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : editing ? text.updateFailed : text.createFailed;
      setError(message);
      notify(message);
    } finally {
      setSubmitting(false);
    }
  }

  const fields = (
    <>
      <label>
        <span>{text.fullName}</span>
        <input id="candidate-fullName" required value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" aria-invalid={invalidField === "fullName"} aria-describedby={invalidField === "fullName" ? "candidate-form-error" : undefined} />
      </label>
      <label>
        <span>{text.email}</span>
        <input id="candidate-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" readOnly={editing} disabled={editing} aria-invalid={invalidField === "email"} aria-describedby={invalidField === "email" ? "candidate-form-error" : undefined} />
      </label>
      <label>
        <span>{text.phoneOptional}</span>
        <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
      </label>
      <label>
        <span>{text.election}</span>
        <select id="candidate-election" required value={electionId} onChange={(e) => setElectionId(e.target.value)} disabled={loadingOptions} aria-invalid={invalidField === "election"} aria-describedby={invalidField === "election" ? "candidate-form-error" : undefined}>
          <option value="">{loadingOptions ? text.loadingElections : text.selectElection}</option>
          {electionOptions.map((row) => (
            <option key={row.id} value={row.id}>
              {row.title}
            </option>
          ))}
        </select>
      </label>
      <fieldset id="candidate-assemblies" className="candidate-multi full" disabled={!electionId} aria-required="true" aria-invalid={invalidField === "assemblies"} aria-describedby={invalidField === "assemblies" ? "candidate-form-error" : undefined} tabIndex={-1}>
        <legend>{text.assemblies}</legend>
        <input
          value={typeQuery}
          onChange={(event) => setTypeQuery(event.target.value)}
          placeholder={electionId ? text.searchAssemblies : text.selectElectionFirst}
          aria-label={text.searchAssemblies}
          disabled={!electionId}
        />
        <div className="candidate-multi-list" role="group" aria-label={text.assemblies}>
          {!electionId ? <p>{text.selectElectionFirstPeriod}</p> : null}
          {electionId && !electionTypes.length ? <p>{text.noAssemblies}</p> : null}
          {visibleTypes.map((type) => (
            <label key={type.id}>
              <input type="checkbox" checked={typeIds.includes(type.id)} onChange={() => toggleType(type.id)} />
              <span>{type.name}</span>
            </label>
          ))}
          {electionId && electionTypes.length > 0 && !visibleTypes.length ? <p>{text.noMatchingAssemblies}</p> : null}
        </div>
      </fieldset>
      <fieldset id="candidate-constituencies" className="candidate-multi full" disabled={!typeIds.length || loadingContests} aria-required="true" aria-invalid={invalidField === "constituencies"} aria-describedby={invalidField === "constituencies" ? "candidate-form-error" : undefined} tabIndex={-1}>
        <legend>{text.constituencies}</legend>
        <input
          value={seatQuery}
          onChange={(event) => setSeatQuery(event.target.value)}
          placeholder={!typeIds.length ? text.selectAssembliesFirst : loadingContests ? text.loadingConstituencies : text.searchCodeOrName}
          aria-label={text.searchConstituencies}
          disabled={!typeIds.length || loadingContests}
        />
        <div className="candidate-multi-list" role="group" aria-label={text.constituencies}>
          {!typeIds.length ? <p>{text.selectAssemblyFirst}</p> : null}
          {selectedTypes.map((type) => {
            const rows = contests.filter((row) => row.constituency.electionType?.id === type.id);
            const visible = rows.filter((row) => matches(seatQuery, constituencyLabel(row, rows)));
            return (
              <div key={type.id} className="candidate-multi-group">
                <strong>{type.name}</strong>
                {!rows.length && !loadingContests ? <p>{text.noConstituencies}</p> : null}
                {visible.map((row) => {
                  const locked = candidate?.seats.find((seat) => seat.contestId === row.id)?.lockedReason;
                  const takenNames = occupiedByConstituency.get(row.constituency.id) || [];
                  const taken = takenNames.length ? fill(text.assignedTo, { names: takenNames.join(", ") }) : "";
                  return (
                    <label key={row.id} title={taken ? text.occupied : undefined}>
                      <input
                        type="checkbox"
                        checked={contestIds.includes(row.id)}
                        disabled={Boolean(locked) || Boolean(taken)}
                        onChange={() => toggleContest(row.id)}
                      />
                      <span>
                        {constituencyLabel(row, rows)}
                        {locked ? ` · ${locked}` : taken ? ` · ${taken}` : ""}
                      </span>
                    </label>
                  );
                })}
                {rows.length > 0 && !visible.length ? <p>{text.noMatchingConstituencies}</p> : null}
              </div>
            );
          })}
        </div>
      </fieldset>
      {selectedContests.length ? (
        <section className="candidate-registration-summary full" aria-label={text.summary}>
          <h3>{text.summary}</h3>
          <p>{electionTitle}</p>
          {selectedTypes.map((type) => {
            const rows = selectedContests.filter((row) => row.constituency.electionType?.id === type.id);
            if (!rows.length) return null;
            return (
              <div key={type.id}>
                <strong>{type.name}</strong>
                <ul>
                  {rows.map((row) => (
                    <li key={row.id}>{constituencyLabel(row, contests)}</li>
                  ))}
                </ul>
              </div>
            );
          })}
          <p>{editing ? text.loginStays : text.accountCreated}</p>
        </section>
      ) : null}
      {fieldError ? (
        <p id="candidate-form-error" className="form-note" role="alert">
          {fieldError}
        </p>
      ) : null}
      {error ? (
        <p className="form-note" role="alert">
          {error}
        </p>
      ) : null}
      <div className="sa-modal-footer">
        <button className="button primary" type="submit" disabled={submitting || loadingOptions}>
          {submitting ? text.saving : editing ? text.saveChanges : text.add}
        </button>
      </div>
    </>
  );

  return (
    <form className="agent-drawer-form" onSubmit={onSubmit} noValidate>
      {fields}
    </form>
  );
}

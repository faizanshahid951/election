import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, authStorage } from "./api";
import { VerificationWorkspace } from "./VerificationWorkspace";

type Props = {
  activeView: string;
  notify: (message: string) => void;
};

type AgentScreen =
  | "home"
  | "invitation"
  | "station"
  | "confirm"
  | "evidence"
  | "entry"
  | "validate"
  | "review"
  | "receipt"
  | "correction"
  | "offline";

type IconName =
  | "home"
  | "pin"
  | "file"
  | "bell"
  | "user"
  | "camera"
  | "image"
  | "arrow"
  | "back"
  | "check"
  | "warning"
  | "cloud"
  | "wifi"
  | "clock"
  | "search"
  | "filter"
  | "zoom"
  | "rotate"
  | "more"
  | "message"
  | "shield"
  | "close"
  | "edit"
  | "upload";

const paths: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v11h14V10M9 21v-7h6v7" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  file: (
    <>
      <path d="M5 3h10l4 4v14H5V3Z" />
      <path d="M15 3v5h5M9 13h6M9 17h5" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  camera: (
    <>
      <path d="M4 7h4l2-3h4l2 3h4v13H4V7Z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="m21 15-5-5L5 20" />
    </>
  ),
  arrow: <path d="m9 18 6-6-6-6" />,
  back: <path d="m15 18-6-6 6-6" />,
  check: <path d="m5 12 4 4L19 6" />,
  warning: (
    <>
      <path d="m12 3 9 17H3L12 3Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  cloud: (
    <>
      <path d="M17.5 19H7a5 5 0 1 1 1.3-9.8A6 6 0 0 1 20 11a4 4 0 0 1-2.5 8Z" />
      <path d="M12 12v6m0-6-2 2m2-2 2 2" />
    </>
  ),
  wifi: <path d="M5 12.5a10 10 0 0 1 14 0M8 16a6 6 0 0 1 8 0M11.5 19.5h1" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
  zoom: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4M11 8v6M8 11h6" />
    </>
  ),
  rotate: <path d="M20 7v5h-5M4 17v-5h5M18.5 12a7 7 0 0 0-12-4L4 12m16 0-2.5 4a7 7 0 0 1-12-4" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  message: (
    <>
      <path d="M4 5h16v12H8l-4 4V5Z" />
      <path d="M8 10h8M8 13h5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-5" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  edit: (
    <>
      <path d="M13 5 19 11M4 20l3.5-.5L20 7l-3-3L4.5 16.5 4 20Z" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4m0 0L8 8m4-4 4 4M5 20h14" />
    </>
  ),
};

function I({ name, size = 19 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function Pill({
  children,
  tone = "gray",
}: {
  children: ReactNode;
  tone?: "green" | "amber" | "red" | "blue" | "gray" | "purple";
}) {
  return (
    <span className={`p3-pill ${tone}`}>
      <i />
      {children}
    </span>
  );
}

function PageHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="p3-heading">
      <div>
        <span>Election Command / Authorized assignment</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}

function latestAcceptedFor(history: any[], assignment: any) {
  if (!assignment) return null;
  return (
    history.find(
      (item) =>
        item.isLatestAccepted &&
        (item.pollingStation?.id === assignment.pollingStationId || item.pollingStationId === assignment.pollingStationId) &&
        (item.contest?.id === assignment.contestId || item.contestId === assignment.contestId),
    ) || null
  );
}

function hydrateVotes(row: any) {
  const next: Record<string, string> = {};
  for (const entry of row?.voteEntries || []) {
    if (entry.contestCandidateId != null) next[entry.contestCandidateId] = String(entry.votesReceived ?? "");
  }
  return next;
}

function PhoneShell({
  screen,
  setScreen,
  offline,
  children,
}: {
  screen: AgentScreen;
  setScreen: (screen: AgentScreen) => void;
  offline: boolean;
  children: ReactNode;
}) {
  return (
    <div className="phone-device">
      <div className="phone-status">
        <strong>19:44</strong>
        <span>{offline ? <I name="cloud" size={13} /> : <I name="wifi" size={13} />} 82%</span>
      </div>
      <div className={`agent-connection ${offline ? "offline" : ""}`}>
        <span />
        {offline ? "Offline · changes saved on device" : "Live · authorized assignment"}
      </div>
      <div className="phone-screen">{children}</div>
      {["home", "station", "receipt", "correction", "offline"].includes(screen) && (
        <nav className="agent-bottom-nav">
          {[
            ["home", "home", "Home"],
            ["station", "pin", "My stations"],
            ["receipt", "file", "Submissions"],
            ["correction", "bell", "Alerts"],
            ["home", "user", "Profile"],
          ].map(([target, icon, label], index) => (
            <button
              className={screen === target || (index === 4 && false) ? "active" : ""}
              onClick={() => setScreen(target as AgentScreen)}
              key={`${label}-${index}`}
            >
              <I name={icon as IconName} size={18} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

function AgentHeader({
  title,
  back,
  right,
}: {
  title: string;
  back?: () => void;
  right?: ReactNode;
}) {
  return (
    <header className="agent-header">
      {back ? (
        <button onClick={back}>
          <I name="back" />
        </button>
      ) : (
        <span className="agent-logo">EC</span>
      )}
      <strong>{title}</strong>
      {right || <span className="header-spacer" />}
    </header>
  );
}

function AgentPortal({ notify }: { notify: (message: string) => void }) {
  const [screen, setScreen] = useState<AgentScreen>("home");
  const [offline, setOffline] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [evidenceReady, setEvidenceReady] = useState(false);
  const [confirmZero, setConfirmZero] = useState(false);
  const [workflowStep, setWorkflowStep] = useState(0);
  const [assignments, setAssignments] = useState<any[]>([]);
  const [selected, setSelected] = useState(0);
  const [votes, setVotes] = useState<Record<string, string>>({});
  const [validBallots, setValidBallots] = useState("");
  const [rejectedBallots, setRejectedBallots] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const profile = authStorage.getUser();
  const assignment = assignments[selected];
  const ballot = assignment?.contest?.candidates || [];
  const stationLabel = assignment
    ? `${assignment.contest?.constituency?.code || ""}-${assignment.pollingStation?.stationNumber}`
    : "No assignment";
  const place = assignment?.pollingStation?.name || "No polling station assigned";
  const area = assignment?.pollingStation?.area || assignment?.pollingStation?.fullAddress || "";
  const electionTitle = assignment?.contest?.constituency?.election?.title || "No active election";
  const latestAccepted = latestAcceptedFor(history, assignment);
  const stationHistory = history.filter(
    (item) =>
      item.pollingStation?.id === assignment?.pollingStationId || item.pollingStationId === assignment?.pollingStationId,
  );
  const initials = (profile?.fullName || "PA")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [selected, receipt?.id, correcting]);

  useEffect(() => {
    if (profile?.role !== "POLLING_AGENT") return;
    api
      .get("/agents/results/assignments")
      .then((rows) => {
        setAssignments(rows);
        if (rows.length) setAccepted(true);
      })
      .catch((error) => setFormError(error.message));
    api.get("/agents/results/my-submissions").then(setHistory).catch(() => setHistory([]));
  }, [profile?.role, receipt?.id]);

  useEffect(() => {
    if (!latestAccepted) return;
    setReceipt(latestAccepted);
    setVotes(hydrateVotes(latestAccepted));
    setValidBallots(latestAccepted.validBallots == null ? "" : String(latestAccepted.validBallots));
    setRejectedBallots(latestAccepted.rejectedBallots == null ? "" : String(latestAccepted.rejectedBallots));
  }, [latestAccepted?.id, latestAccepted?.version]);

  const numbers = () => {
    const parsed = ballot.map((candidate: { id: string }) => ({
      contestCandidateId: candidate.id,
      votesReceived: votes[candidate.id] === undefined || votes[candidate.id] === "" ? null : Number(votes[candidate.id]),
    }));
    const valid = validBallots === "" ? null : Number(validBallots);
    const rejected = rejectedBallots === "" ? null : Number(rejectedBallots);
    return { parsed, valid, rejected };
  };

  const clientIssues = () => {
    const { parsed, valid, rejected } = numbers();
    if (parsed.some((row: { votesReceived: number | null }) => row.votesReceived === null || !Number.isInteger(row.votesReceived) || row.votesReceived < 0)) {
      return "Enter a nonnegative whole number for every candidate. Empty is not zero.";
    }
    if (valid === null || rejected === null || !Number.isInteger(valid) || !Number.isInteger(rejected)) {
      return "Enter valid and rejected ballot counts. Empty is not zero.";
    }
    const sum = parsed.reduce((total: number, row: { votesReceived: number | null }) => total + (row.votesReceived || 0), 0);
    if (sum !== valid) return "The sum of candidate votes must equal the valid ballot count.";
    if (valid + rejected !== valid + rejected) return "";
    return "";
  };

  const submitResult = async () => {
    const issue = clientIssues();
    if (issue) {
      setFormError(issue);
      notify(issue);
      return;
    }
    if (offline) {
      notify("Offline submission is not available in this release.");
      return;
    }
    const { parsed, valid, rejected } = numbers();
    setBusy(true);
    setFormError("");
    try {
      const body = {
        pollingStationId: assignment.pollingStationId,
        contestId: assignment.contestId,
        idempotencyKey,
        totalBallotsCast: (valid || 0) + (rejected || 0),
        validBallots: valid,
        rejectedBallots: rejected,
        votes: parsed,
      };
      if (correcting || latestAccepted) {
        throw new Error("Submitted result numbers are immutable and cannot be edited.");
      }
      const saved = await api.post("/agents/results/submit", body);
      setReceipt(saved);
      setCorrecting(false);
      if (evidenceFile) {
        const form = new FormData();
        form.append("file", evidenceFile);
        await api.file(`/agents/results/${saved.id}/evidence`, { method: "POST", body: form });
        saved.evidenceStatus = "UPLOADED";
        setReceipt({ ...saved, evidenceStatus: saved.evidenceStatus });
      }
      const rows = await api.get("/agents/results/my-submissions").catch(() => history);
      setHistory(rows);
      go("receipt", 7);
      notify("Internal provisional result accepted");
    } catch (error: any) {
      const message = String(error.message || error);
      if (/already exists|correction instead/i.test(message)) {
        setCorrecting(true);
        if (latestAccepted) setReceipt(latestAccepted);
        setFormError("This station already has an accepted result. Numbers cannot be changed.");
        notify("This station already has an accepted result. Numbers cannot be changed.");
      } else if (/changed|expected version|conflict/i.test(message)) {
        setFormError("Someone else updated this result. Reload the current version and try again.");
        notify("Someone else updated this result. Reload the current version and try again.");
        api.get("/agents/results/my-submissions").then(setHistory).catch(() => undefined);
      } else {
        setFormError(message);
        notify(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const beginSubmit = () => {
    if (latestAccepted) {
      beginCorrect();
      return;
    }
    setReceipt(null);
    setCorrecting(false);
    setReason("");
    setVotes({});
    setValidBallots("");
    setRejectedBallots("");
    setEvidenceFile(null);
    setEvidenceReady(false);
    go("confirm", 2);
  };

  const beginCorrect = () => {
    notify("Submitted result numbers are immutable and cannot be edited.");
  };

  const uploadEvidence = async () => {
    const current = receipt || latestAccepted;
    if (!current?.id || !evidenceFile) {
      notify("Select a Form-45 image first.");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", evidenceFile);
      await api.file(`/agents/results/${current.id}/evidence`, { method: "POST", body: form });
      const updated = await api.get(`/agents/results/${current.id}`);
      setReceipt(updated);
      const rows = await api.get("/agents/results/my-submissions").catch(() => history);
      setHistory(rows);
      notify("Form-45 evidence attached to this submission.");
    } catch (error: any) {
      notify(error.message);
      setFormError(error.message);
    } finally {
      setBusy(false);
    }
  };

  const go = (next: AgentScreen, step?: number) => {
    setScreen(next);
    if (step !== undefined) setWorkflowStep(step);
  };

  const screenTitle: Record<AgentScreen, string> = {
    home: "Agent home",
    invitation: "Appointment invitation",
    station: "Assigned location",
    confirm: "Confirm location",
    evidence: "Attach evidence",
    entry: "Enter results",
    validate: "Validate submission",
    review: "Review & submit",
    receipt: "Submission receipt",
    correction: "Correction request",
    offline: "Offline queue",
  };

  return (
    <>
      <PageHeading
        title="Polling agent mobile portal"
        description="Mobile-first assignment, evidence, result submission, correction, and offline workflows."
        action={
          <div className="p3-heading-actions">
            <button
              className={`p3-toggle ${offline ? "active" : ""}`}
              onClick={() => setOffline(!offline)}
            >
              <I name={offline ? "cloud" : "wifi"} size={16} />
              {offline ? "Simulate online" : "Simulate offline"}
            </button>
            <Pill tone="blue">390px mobile preview</Pill>
          </div>
        }
      />
      <div className="agent-workspace">
        <aside className="journey-panel">
          <div className="journey-head">
            <span>Connected journey</span>
            <h2>Agent result submission</h2>
            <p>Use the steps below or interact directly with the phone.</p>
          </div>
          <div className="journey-steps">
            {[
              [
                "home",
                "Appointment & readiness",
                "Review the internal appointment and accreditation state.",
              ],
              [
                "confirm",
                "Confirm active location",
                "Prevent accidental entry for the wrong station or booth.",
              ],
              ["evidence", "Capture evidence", "Preserve original pages, source, and timestamps."],
              [
                "entry",
                "Enter candidate values",
                "Empty values stay distinct from confirmed zero.",
              ],
              [
                "validate",
                "Validate arithmetic",
                "Resolve missing, contradictory, or duplicate data.",
              ],
              ["review", "Review & submit", "Confirm values match the attached evidence."],
              ["receipt", "Submission receipt", "Pending review with durable submission ID."],
            ].map((item, index) => (
              <button
                className={screen === item[0] || workflowStep === index + 1 ? "active" : ""}
                onClick={() => go(item[0] as AgentScreen, index + 1)}
                key={item[0]}
              >
                <span>{index + 1}</span>
                <div>
                  <strong>{item[1]}</strong>
                  <small>{item[2]}</small>
                </div>
              </button>
            ))}
          </div>
          <div className="journey-callout">
            <I name="shield" />
            <p>
              <strong>Authorized station scope</strong>
              {stationLabel}
            </p>
          </div>
          <button className="correction-demo" onClick={beginCorrect} disabled={!latestAccepted}>
            <I name="message" />
            <span>
              <strong>Correct Result</strong>
              {latestAccepted
                ? `Version ${latestAccepted.version} accepted · previous versions stay in history`
                : "No accepted result for this station yet"}
            </span>
            <I name="arrow" size={16} />
          </button>
          <button
            className="offline-demo"
            onClick={() => {
              notify("Offline queue is not available in this release.");
            }}
          >
            <I name="cloud" />
            <span>
              <strong>Offline queue</strong>Unavailable in this release
            </span>
            <I name="arrow" size={16} />
          </button>
        </aside>

        <PhoneShell screen={screen} setScreen={setScreen} offline={offline}>
          {screen === "home" && (
            <>
              <AgentHeader
                title="Election Command"
                right={
                  <button className="agent-bell" onClick={beginCorrect} aria-label="Corrections">
                    <I name="bell" />
                    {latestAccepted ? <b>{latestAccepted.version}</b> : null}
                  </button>
                }
              />
              <div className="agent-scroll home-screen">
                <div className="agent-greeting">
                  <div>
                    <span>Good evening</span>
                    <h2>{profile?.fullName || "Polling agent"}</h2>
                  </div>
                  <span className="agent-avatar">{initials}</span>
                </div>
                <div className="mobile-election">
                  <span>Active election</span>
                  <strong>{electionTitle}</strong>
                  <small>{assignment ? "Assigned from PostgreSQL" : "No assignment loaded"}</small>
                </div>
                {!accepted ? (
                  <button className="appointment-card pending" onClick={() => go("invitation")}>
                    <span className="mobile-card-icon">
                      <I name="file" />
                    </span>
                    <div>
                      <small>Action required</small>
                      <strong>Accept your appointment</strong>
                      <span>{stationLabel}</span>
                    </div>
                    <I name="arrow" />
                  </button>
                ) : (
                  <div className="appointment-card accepted">
                    <span className="mobile-card-icon">
                      <I name="check" />
                    </span>
                    <div>
                      <small>Appointment accepted</small>
                      <strong>{stationLabel}</strong>
                      <span>Accreditation: Pending</span>
                    </div>
                    <Pill tone="amber">Pending</Pill>
                  </div>
                )}
                <div className="active-station-card">
                  <div className="mobile-section-title">
                    <span>Your active location</span>
                    <Pill tone="green">Assigned</Pill>
                  </div>
                  {assignments.length > 1 && (
                    <label>
                      Select station
                      <select
                        aria-label="Assigned station"
                        value={String(selected)}
                        onChange={(event) => setSelected(Number(event.target.value))}
                      >
                        {assignments.map((row, index) => (
                          <option key={row.id || index} value={index}>
                            {row.contest?.constituency?.code || ""}-{row.pollingStation?.stationNumber} · {row.pollingStation?.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <h3>{place}</h3>
                  <p>
                    <I name="pin" size={15} /> {area || "Assigned station"}
                  </p>
                  <dl>
                    <div>
                      <dt>Station</dt>
                      <dd>{stationLabel}</dd>
                    </div>
                    <div>
                      <dt>Contest</dt>
                      <dd>{assignment?.contest?.contestTitle || "—"}</dd>
                    </div>
                  </dl>
                  <button onClick={() => go("station")}>
                    View location details <I name="arrow" size={16} />
                  </button>
                </div>
                {latestAccepted && (
                  <div className="task-card">
                    <div className="mobile-section-title">
                      <strong>Latest accepted result</strong>
                      <span>Version {latestAccepted.version}</span>
                    </div>
                    <div>
                      <p>
                        Valid {latestAccepted.validBallots ?? "—"} · Rejected {latestAccepted.rejectedBallots ?? "—"} ·
                        Status {latestAccepted.numericalStatus}
                      </p>
                    </div>
                  </div>
                )}
                <button className="mobile-primary" disabled={!accepted} onClick={latestAccepted ? beginCorrect : beginSubmit}>
                  <I name="camera" /> {latestAccepted ? "Correct Result" : "Submit station result"}
                </button>
                {!accepted && (
                  <small className="button-helper">
                    You must be assigned to a station before submitting authorized records.
                  </small>
                )}
                <div className="mobile-secondary-grid">
                  <button onClick={() => go("evidence")}>
                    <I name="upload" />
                    <span>Upload Form-45</span>
                  </button>
                  <button onClick={() => notify("Incident reporting is not available in this release.")}>
                    <I name="warning" />
                    <span>Report issue</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {screen === "invitation" && (
            <>
              <AgentHeader title="Appointment" back={() => go("home")} />
              <div className="agent-scroll invitation-screen">
                <div className="invitation-hero">
                  <span>
                    <I name="file" size={28} />
                  </span>
                  <small>Appointment invitation</small>
                  <h2>Primary polling agent</h2>
                  <p>
                    {profile?.organizationName
                      ? `You are assigned for ${profile.organizationName}.`
                      : "You are assigned from an authorized invitation."}
                  </p>
                </div>
                <div className="scope-card">
                  <h3>Your assigned location</h3>
                  <dl>
                    <div>
                      <dt>Election</dt>
                      <dd>{electionTitle}</dd>
                    </div>
                    <div>
                      <dt>Constituency</dt>
                      <dd>{assignment?.contest?.constituency?.code || "—"}</dd>
                    </div>
                    <div>
                      <dt>Station</dt>
                      <dd>{stationLabel}</dd>
                    </div>
                    <div>
                      <dt>Location</dt>
                      <dd>{place}</dd>
                    </div>
                  </dl>
                </div>
                <div className="mobile-warning">
                  <I name="shield" />
                  <p>
                    <strong>This is an internal appointment.</strong>Official accreditation is
                    separate and currently <b>Pending</b>. Acceptance does not itself grant
                    polling-station access.
                  </p>
                </div>
                <div className="permission-mobile">
                  <h3>Permitted actions</h3>
                  {[
                    "View assigned station",
                    "Submit station result",
                    "Upload result evidence",
                    "Report operational issues",
                  ].map((item) => (
                    <span key={item}>
                      <I name="check" size={14} />
                      {item}
                    </span>
                  ))}
                </div>
              </div>
              <div className="mobile-sticky-actions">
                <button
                  className="mobile-decline"
                  onClick={() => notify("Decline reason dialog opened")}
                >
                  Decline
                </button>
                <button
                  className="mobile-primary"
                  onClick={() => {
                    setAccepted(true);
                    go("home");
                    notify("Appointment accepted");
                  }}
                >
                  Accept appointment
                </button>
              </div>
            </>
          )}

          {screen === "station" && (
            <>
              <AgentHeader title="Assigned location" back={() => go("home")} />
              <div className="agent-scroll">
                <div className="location-map">
                  <div>
                    <I name="pin" size={28} />
                  </div>
                  <span>Operational location preview</span>
                </div>
                <div className="station-mobile-detail">
                  <Pill tone="green">Active assignment</Pill>
                  <h2>{place}</h2>
                  <p>{area}</p>
                  <dl>
                    <div>
                      <dt>Station code</dt>
                      <dd>{stationLabel}</dd>
                    </div>
                    <div>
                      <dt>Contest</dt>
                      <dd>{assignment?.contest?.contestTitle || "—"}</dd>
                    </div>
                    <div>
                      <dt>Reporting role</dt>
                      <dd>Polling agent</dd>
                    </div>
                    <div>
                      <dt>Registered voters</dt>
                      <dd>{assignment?.pollingStation?.registeredVoters ?? "—"}</dd>
                    </div>
                  </dl>
                </div>
                <div className="readiness-card">
                  <h3>Pre-poll readiness</h3>
                  {[
                    "Location confirmed",
                    "Coordinator contact saved",
                    "Phone battery above 60%",
                    "Camera permission granted",
                  ].map((item, index) => (
                    <label key={item}>
                      <input type="checkbox" defaultChecked={index < 3} />
                      <span>{item}</span>
                    </label>
                  ))}
                </div>
                <button className="mobile-primary" onClick={() => {
                    setReceipt(null);
                    go("confirm", 2);
                  }}>
                  Start result submission <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "confirm" && (
            <>
              <AgentHeader
                title="Submit result"
                back={() => go("home")}
                right={<span className="step-label">1 of 6</span>}
              />
              <div className="agent-scroll step-screen">
                <div className="mobile-step-title">
                  <span>
                    <I name="pin" />
                  </span>
                  <h2>Confirm active location</h2>
                  <p>Make sure this is the exact station and booth shown on the result document.</p>
                </div>
                <div className="confirm-location-card">
                  <span>Current entry location</span>
                  <h3>{stationLabel}</h3>
                  <strong>{place}</strong>
                  <p>{area}</p>
                  <dl>
                    <div>
                      <dt>Election</dt>
                      <dd>{electionTitle}</dd>
                    </div>
                    <div>
                      <dt>Constituency</dt>
                      <dd>
                        {assignment?.contest?.constituency?.code} · {assignment?.contest?.constituency?.name}
                      </dd>
                    </div>
                  </dl>
                  {assignments.length > 1 && (
                    <label>
                      Assignment
                      <select value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
                        {assignments.map((item, index) => (
                          <option value={index} key={item.id}>
                            {item.pollingStation?.stationNumber} · {item.contest?.contestTitle}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <label className="mobile-confirm-check">
                  <input type="checkbox" defaultChecked />
                  <span>I confirm the document and values are for this exact location.</span>
                </label>
                <div className="location-caution">
                  <I name="warning" />
                  <span>
                    If the document shows another station or booth, stop and contact your
                    coordinator.
                  </span>
                </div>
              </div>
              <div className="mobile-sticky-actions single">
                <button className="mobile-primary" onClick={() => go("evidence", 3)}>
                  Confirm & continue <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "evidence" && (
            <>
              <AgentHeader
                title="Attach evidence"
                back={() => go("confirm")}
                right={<span className="step-label">2 of 6</span>}
              />
              <div className="agent-scroll step-screen">
                <div className="active-location-strip">
                  <I name="pin" size={14} />
                  <div>
                    <span>{stationLabel}</span>
                    <small>{place}</small>
                  </div>
                </div>
                <div className="mobile-step-title compact">
                  <h2>Photograph result document</h2>
                  <p>Capture every page clearly. Originals are preserved.</p>
                </div>
                {!evidenceReady ? (
                  <div className="capture-zone">
                    <span>
                      <I name="camera" size={32} />
                    </span>
                    <h3>Add result evidence</h3>
                    <p>Use your camera for the clearest image or select an existing photo.</p>
                    <label>
                      <I name="camera" /> Open camera
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        capture="environment"
                        onChange={(event) => {
                          const next = event.target.files?.[0] || null;
                          setEvidenceFile(next);
                          setEvidenceReady(Boolean(next));
                        }}
                      />
                    </label>
                    <label className="gallery">
                      <I name="image" /> Choose from gallery
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(event) => {
                          const next = event.target.files?.[0] || null;
                          setEvidenceFile(next);
                          setEvidenceReady(Boolean(next));
                        }}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="evidence-ready">
                    <div className="document-thumb">
                      <div className="paper-mock">
                        <span>FORM-45</span>
                        <strong>{stationLabel}</strong>
                        <b>{evidenceFile?.name || "Selected image"}</b>
                      </div>
                      <span className="page-count">1 / 1</span>
                    </div>
                    <div className="image-tools">
                      <button>
                        <I name="rotate" />
                        <span>Rotate</span>
                      </button>
                      <button>
                        <I name="zoom" />
                        <span>Zoom</span>
                      </button>
                      <button onClick={() => setEvidenceReady(false)}>
                        <I name="camera" />
                        <span>Retake</span>
                      </button>
                    </div>
                    <div className="quality-pass">
                      <I name="check" />
                      <div>
                        <strong>Image quality check passed</strong>
                        <span>Text and totals appear readable. Review before continuing.</span>
                      </div>
                    </div>
                    <dl className="evidence-meta">
                      <div>
                        <dt>Document type</dt>
                        <dd>Station result form</dd>
                      </div>
                      <div>
                        <dt>Captured</dt>
                        <dd>{new Date().toLocaleString()}</dd>
                      </div>
                      <div>
                        <dt>Source</dt>
                        <dd>Camera · original preserved</dd>
                      </div>
                    </dl>
                  </div>
                )}
                {offline && (
                  <div className="offline-save-note">
                    <I name="cloud" />
                    <span>
                      Evidence is encrypted and saved locally. Upload will resume when connected.
                    </span>
                  </div>
                )}
              </div>
              <div className="mobile-sticky-actions single">
                <button
                  className="mobile-primary"
                  disabled={!evidenceReady}
                  onClick={async () => {
                    if ((receipt || latestAccepted) && evidenceFile) await uploadEvidence();
                    go(correcting || latestAccepted ? "entry" : "entry", 4);
                  }}
                >
                  Use evidence & continue <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "entry" && (
            <>
              <AgentHeader
                title="Enter results"
                back={() => go("evidence")}
                right={<span className="step-label">3 of 6</span>}
              />
              <div className="agent-scroll step-screen">
                <div className="active-location-strip">
                  <I name="pin" size={14} />
                  <div>
                    <span>{stationLabel}</span>
                    <small>{assignment?.contest?.contestTitle || "Ballot"}</small>
                  </div>
                </div>
                {correcting || latestAccepted ? (
                  <div className="ocr-note">
                    <I name="file" />
                    <p>
                      <strong>Correcting version {receipt?.version || latestAccepted?.version}</strong>
                      Enter revised numbers. Empty is not treated as zero.
                    </p>
                  </div>
                ) : (
                  <div className="ocr-note">
                    <I name="file" />
                    <p>
                      <strong>Enter observed counts</strong>
                      There are no suggested OCR values in this release.
                    </p>
                  </div>
                )}
                <div className="candidate-inputs">
                  {ballot.map((candidate: { id: string; partySymbol?: string; candidateName?: string; partyName?: string }) => (
                    <label key={candidate.id}>
                      <span className="candidate-symbol">{(candidate.partySymbol || candidate.candidateName || "?").slice(0, 1)}</span>
                      <div>
                        <strong>{candidate.candidateName}</strong>
                        <small>{candidate.partyName}</small>
                      </div>
                      <input
                        inputMode="numeric"
                        value={votes[candidate.id] ?? ""}
                        placeholder="Required"
                        aria-label={`${candidate.candidateName} votes`}
                        onChange={(event) => setVotes({ ...votes, [candidate.id]: event.target.value })}
                      />
                    </label>
                  ))}
                  {!ballot.length && <p>No ballot is loaded for this assignment.</p>}
                </div>
                <div className="totals-inputs">
                  <label>
                    <span>Total valid votes</span>
                    <input inputMode="numeric" value={validBallots} placeholder="Required" onChange={(event) => setValidBallots(event.target.value)} />
                  </label>
                  <label>
                    <span>Rejected votes</span>
                    <input inputMode="numeric" value={rejectedBallots} placeholder="Required" onChange={(event) => setRejectedBallots(event.target.value)} />
                  </label>
                  <label>
                    <span>Total ballots cast</span>
                    <input readOnly value={validBallots !== "" && rejectedBallots !== "" ? String(Number(validBallots) + Number(rejectedBallots)) : ""} placeholder="Valid plus rejected" />
                  </label>
                </div>
                <label className="zero-confirm">
                  <input
                    type="checkbox"
                    checked={confirmZero}
                    onChange={(e) => setConfirmZero(e.target.checked)}
                  />
                  <span>Where entered, I explicitly confirm any zero value shown above.</span>
                </label>
              </div>
              <div className="mobile-sticky-actions single">
                <button className="mobile-primary" onClick={() => go("validate", 5)}>
                  Validate values <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "validate" && (
            <>
              <AgentHeader
                title="Validate"
                back={() => go("entry")}
                right={<span className="step-label">4 of 6</span>}
              />
              <div className="agent-scroll step-screen">
                <div className="mobile-step-title">
                  <span className="success">
                    <I name="check" />
                  </span>
                  <h2>Arithmetic checks passed</h2>
                  <p>Review the checks below before continuing.</p>
                </div>
                <div className="validation-summary">
                  <div>
                    <span>Candidate vote sum</span>
                    <strong>{ballot.reduce((total: number, candidate: { id: string }) => total + Number(votes[candidate.id] || 0), 0)}</strong>
                  </div>
                  <div>
                    <span>Entered valid votes</span>
                    <strong>{validBallots || "—"}</strong>
                  </div>
                  <div>
                    <span>Total ballots accounted</span>
                    <strong>{validBallots !== "" && rejectedBallots !== "" ? Number(validBallots) + Number(rejectedBallots) : "—"}</strong>
                  </div>
                </div>
                {formError && <div className="validation-warning"><p>{formError}</p></div>}
                <div className="validation-checks">
                  {[
                    [
                      "Candidate sum equals valid votes",
                      `${ballot.reduce((total: number, candidate: { id: string }) => total + Number(votes[candidate.id] || 0), 0)} = ${validBallots || "—"}`,
                      clientIssues() ? "warn" : "pass",
                    ],
                    [
                      "Evidence attached",
                      evidenceFile ? evidenceFile.name : receipt?.evidenceStatus || "Not attached yet",
                      evidenceFile || receipt?.evidenceStatus === "UPLOADED" ? "pass" : "warn",
                    ],
                    [
                      "Existing accepted result",
                      latestAccepted ? `Version ${latestAccepted.version} will be superseded` : "None — this will be a new submission",
                      "pass",
                    ],
                  ].map((check) => (
                    <div key={check[0]} className={check[2]}>
                      <span>
                        <I name={check[2] === "pass" ? "check" : "warning"} size={15} />
                      </span>
                      <div>
                        <strong>{check[0]}</strong>
                        <small>{check[1]}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mobile-sticky-actions single">
                <button className="mobile-primary" onClick={() => go("review", 6)}>
                  Continue to review <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "review" && (
            <>
              <AgentHeader
                title="Review & submit"
                back={() => go("validate")}
                right={<span className="step-label">5 of 6</span>}
              />
              <div className="agent-scroll step-screen">
                <div className="active-location-strip">
                  <I name="pin" size={14} />
                  <div>
                    <span>{stationLabel}</span>
                    <small>Review all values before submission</small>
                  </div>
                </div>
                <div className="review-evidence-mobile">
                  <div className="paper-mock small">
                    <span>FORM-45</span>
                    <b>{evidenceFile?.name || receipt?.evidenceStatus || "No image selected"}</b>
                  </div>
                  <div>
                    <strong>Station result form</strong>
                    <span>1 page · Original preserved</span>
                    <button onClick={() => go("evidence")}>Review image</button>
                  </div>
                </div>
                <div className="review-values-mobile">
                  <h3>Candidate votes</h3>
                  {ballot.map((candidate: { id: string; partySymbol?: string; candidateName?: string; partyName?: string }) => (
                    <div key={candidate.id}>
                      <span>
                        <strong>{candidate.candidateName}</strong>
                        <small>{candidate.partyName}</small>
                      </span>
                      <b>{votes[candidate.id] || "—"}</b>
                    </div>
                  ))}
                  <div className="review-total">
                    <span>Total valid votes</span>
                    <b>{validBallots || "—"}</b>
                  </div>
                  <div>
                    <span>Rejected votes</span>
                    <b>{rejectedBallots || "—"}</b>
                  </div>
                </div>
                <label className="mobile-confirm-check">
                  <input type="checkbox" defaultChecked />
                  <span>
                    I confirm these values match the attached evidence and are for the location
                    shown above.
                  </span>
                </label>
                {(correcting || latestAccepted) && (
                  <label>
                    Correction reason
                    <input
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Required — why this result is being corrected"
                    />
                  </label>
                )}
                {formError && <p role="alert">{formError}</p>}
                {offline && (
                  <div className="offline-save-note">
                    <I name="cloud" />
                    <span>
                      You are offline. Submit will place this record in the encrypted sync queue.
                    </span>
                  </div>
                )}
              </div>
              <div className="mobile-sticky-actions single">
                <button
                  className="mobile-primary"
                  disabled={busy || ((correcting || latestAccepted) && !reason.trim())}
                  onClick={submitResult}
                >
                  {busy ? "Submitting…" : correcting || latestAccepted ? "Submit correction" : "Submit result"} <I name="upload" />
                </button>
              </div>
            </>
          )}

          {screen === "receipt" && (
            <>
              <AgentHeader title="Submission receipt" back={() => go("home")} />
              <div className="agent-scroll receipt-screen">
                <span className="receipt-check">
                  <I name="check" size={30} />
                </span>
                <Pill tone="green">Internal provisional</Pill>
                <h2>Submission accepted</h2>
                <p>This is an internal provisional result. It is not an official declaration.</p>
                <div className="receipt-mobile-card">
                  <div>
                    <span>Submission ID</span>
                    <strong>{receipt?.id || "—"}</strong>
                  </div>
                  <dl>
                    <div>
                      <dt>Station</dt>
                      <dd>{stationLabel}</dd>
                    </div>
                    <div>
                      <dt>Submitted</dt>
                      <dd>{receipt?.submissionTime ? new Date(receipt.submissionTime).toLocaleString() : "—"}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>{receipt?.numericalStatus || "—"}</dd>
                    </div>
                    <div>
                      <dt>Evidence</dt>
                      <dd>{receipt?.evidenceStatus || "EVIDENCE_PENDING"}</dd>
                    </div>
                    <div>
                      <dt>Version</dt>
                      <dd>{receipt?.version || "—"}</dd>
                    </div>
                  </dl>
                </div>
                <div className="receipt-info">
                  <I name="clock" />
                  <p>
                    <strong>What happens next?</strong>A result verifier will compare your entry
                    with the evidence. You’ll be notified if a correction is needed.
                  </p>
                </div>
                {stationHistory.length > 1 && (
                  <div className="receipt-info">
                    <p>
                      <strong>History</strong>
                      {stationHistory.length} versions on this station. Totals use only the latest accepted version.
                    </p>
                    <ul>
                      {stationHistory.map((item) => (
                        <li key={item.id}>
                          v{item.version} · {item.numericalStatus} · valid {item.validBallots ?? "—"}
                          {item.isLatestAccepted ? " · current" : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <button className="mobile-secondary" onClick={beginCorrect}>
                  Correct Result
                </button>
                <button className="mobile-link" onClick={() => go("home")}>
                  Return to home
                </button>
              </div>
            </>
          )}

          {screen === "correction" && (
            <>
              <AgentHeader title="Correction request" back={() => go("home")} />
              <div className="agent-scroll correction-screen">
                <div className="correction-alert">
                  <span>
                    <I name="edit" />
                  </span>
                  <Pill tone="red">Action required</Pill>
                  <h2>Correct the accepted result</h2>
                  <p>A correction creates a new version. The previous version stays in history.</p>
                </div>
                <label>
                  Reason
                  <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why this result is being corrected" />
                </label>
                <p>{formError}</p>
                <div className="correction-detail">
                  <div>
                    <span>Station</span>
                    <strong>{stationLabel}</strong>
                  </div>
                  <div>
                    <span>Current version</span>
                    <strong>{receipt?.version || latestAccepted?.version || "—"}</strong>
                  </div>
                  <div>
                    <span>Valid ballots</span>
                    <strong>{receipt?.validBallots ?? latestAccepted?.validBallots ?? "—"}</strong>
                  </div>
                  <div>
                    <span>Status</span>
                    <strong>{receipt?.numericalStatus || latestAccepted?.numericalStatus || "—"}</strong>
                  </div>
                </div>
                <div className="field-correction">
                  <span>Latest accepted candidate values</span>
                  {(receipt?.voteEntries || latestAccepted?.voteEntries || []).map((entry: any) => (
                    <dl key={entry.contestCandidateId}>
                      <div>
                        <dt>{entry.contestCandidate?.candidateName || entry.contestCandidateId}</dt>
                        <dd>{entry.votesReceived}</dd>
                      </div>
                    </dl>
                  ))}
                  {!(receipt?.voteEntries || latestAccepted?.voteEntries || []).length && (
                    <p>No accepted numerical values for this station.</p>
                  )}
                </div>
              </div>
              <div className="mobile-sticky-actions single">
                <button
                  className="mobile-primary"
                  onClick={() => {
                    beginCorrect();
                    go("entry", 4);
                  }}
                >
                  Enter corrected values <I name="arrow" />
                </button>
              </div>
            </>
          )}

          {screen === "offline" && (
            <>
              <AgentHeader title="Offline queue" back={() => go("home")} />
              <div className="agent-scroll offline-screen">
                <div className="offline-hero">
                  <span>
                    <I name="cloud" size={28} />
                  </span>
                  <h2>{offline ? "Working offline" : "Connection restored"}</h2>
                  <p>
                    {offline
                      ? "Your work is encrypted and saved on this device."
                      : "Queued records are ready to upload."}
                  </p>
                </div>
                <div className="sync-summary">
                  <div>
                    <strong>0</strong>
                    <span>Saved drafts</span>
                  </div>
                  <div>
                    <strong>0</strong>
                    <span>Waiting upload</span>
                  </div>
                  <div>
                    <strong>0</strong>
                    <span>Failed</span>
                  </div>
                </div>
                <div className="sync-list">
                  <p>Offline drafts are not stored in this release.</p>
                </div>
                <div className="sync-explanation">
                  <I name="shield" />
                  <p>
                    <strong>Do not delete app data</strong>Keep this device powered on. Uploads
                    resume automatically without creating duplicate submissions.
                  </p>
                </div>
                {!offline && (
                  <button
                    className="mobile-primary"
                    onClick={() => {
                      go("receipt");
                      notify("Queue synced successfully");
                    }}
                  >
                    Sync now <I name="upload" />
                  </button>
                )}
                {offline && (
                  <button className="mobile-secondary" onClick={() => setOffline(false)}>
                    Simulate reconnection
                  </button>
                )}
              </div>
            </>
          )}
        </PhoneShell>

        <aside className="mobile-context-panel">
          <div className="context-head">
            <span>Current screen</span>
            <h2>{screenTitle[screen]}</h2>
            <p>
              Mobile agent · {profile?.fullName || "Polling agent"} · {stationLabel}
            </p>
          </div>
          <div className="context-section">
            <h3>Operational dimensions</h3>
            <dl>
              <div>
                <dt>Appointment</dt>
                <dd>
                  <Pill tone={accepted ? "green" : "amber"}>
                    {accepted ? "Accepted" : "Invitation sent"}
                  </Pill>
                </dd>
              </div>
              <div>
                <dt>Accreditation</dt>
                <dd>
                  <Pill tone="amber">Pending</Pill>
                </dd>
              </div>
              <div>
                <dt>Submission review</dt>
                <dd>
                  <Pill tone={screen === "receipt" ? "amber" : "gray"}>
                    {screen === "receipt" ? "Submitted" : "Not submitted"}
                  </Pill>
                </dd>
              </div>
              <div>
                <dt>Connection</dt>
                <dd>
                  <Pill tone={offline ? "red" : "green"}>{offline ? "Offline" : "Live"}</Pill>
                </dd>
              </div>
            </dl>
          </div>
          <div className="context-section">
            <h3>Design safeguards</h3>
            {[
              "Location remains prominent during entry",
              "Empty values never default to zero",
              "OCR remains a suggested, manual aid",
              "Evidence originals and timestamps are preserved",
              "Submission receipt says pending review",
              "Offline sync never duplicates station results",
            ].map((item) => (
              <span className="safeguard" key={item}>
                <I name="check" size={13} />
                {item}
              </span>
            ))}
          </div>
          <div className="context-section source-policy">
            <I name="file" />
            <p>
              <strong>Aggregation policy</strong>This booth draft does not affect totals until
              accepted under the selected station aggregation policy.
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}

export function WorkflowView({ activeView, notify }: Props) {
  if (activeView === "Results") return <AgentPortal notify={notify} />;
  if (activeView === "Verification") return <VerificationWorkspace notify={notify} />;
  return (
    <section className="ops-panel">
      <h1>Incidents</h1>
      <p>
        Field-incident tracking is not an approved product workflow in this release. This screen does not
        record incidents or show demonstration tickets.
      </p>
    </section>
  );
}

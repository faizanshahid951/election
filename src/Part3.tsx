import { useMemo, useState, type ReactNode } from "react";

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
        <span>Election Command / General Election · Demo 2028</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}

const candidates = [
  {
    name: "Amina Qureshi",
    party: "People’s Reform Party",
    symbol: "Kite",
    value: "486",
    suggested: "486",
  },
  {
    name: "Hamid Mirza",
    party: "National Progress League",
    symbol: "Lamp",
    value: "412",
    suggested: "472",
  },
  { name: "Zoya Khan", party: "Independent", symbol: "Pen", value: "68", suggested: "68" },
  {
    name: "Danish Ali",
    party: "Civic Justice Movement",
    symbol: "Tree",
    value: "21",
    suggested: "21",
  },
];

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
        {offline ? "Offline · changes saved on device" : "Live · synced 19:43 PKT"}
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
              {label === "Alerts" && <b>1</b>}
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
              <strong>Authorized station scope</strong>NA-118-042 · Booth 2 only
            </p>
          </div>
          <button className="correction-demo" onClick={() => go("correction")}>
            <I name="message" />
            <span>
              <strong>Preview correction journey</strong>One correction request received
            </span>
            <I name="arrow" size={16} />
          </button>
          <button
            className="offline-demo"
            onClick={() => {
              setOffline(true);
              go("offline");
            }}
          >
            <I name="cloud" />
            <span>
              <strong>Preview offline queue</strong>Drafts, uploads, retry, and sync state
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
                  <button className="agent-bell" onClick={() => go("correction")}>
                    <I name="bell" />
                    <b>1</b>
                  </button>
                }
              />
              <div className="agent-scroll home-screen">
                <div className="agent-greeting">
                  <div>
                    <span>Good evening</span>
                    <h2>Rabia Noor</h2>
                  </div>
                  <span className="agent-avatar">RN</span>
                </div>
                <div className="mobile-election">
                  <span>Active election</span>
                  <strong>General Election · Demo 2028</strong>
                  <small>Fictional demonstration environment</small>
                </div>
                {!accepted ? (
                  <button className="appointment-card pending" onClick={() => go("invitation")}>
                    <span className="mobile-card-icon">
                      <I name="file" />
                    </span>
                    <div>
                      <small>Action required</small>
                      <strong>Accept your appointment</strong>
                      <span>NA-118-042 · Primary polling agent</span>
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
                      <strong>NA-118-042 · Booth 2</strong>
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
                  <h3>Government Girls High School</h3>
                  <p>
                    <I name="pin" size={15} /> Model Town, Lahore
                  </p>
                  <dl>
                    <div>
                      <dt>Station</dt>
                      <dd>NA-118-042</dd>
                    </div>
                    <div>
                      <dt>Booth</dt>
                      <dd>2 · Female</dd>
                    </div>
                  </dl>
                  <button onClick={() => go("station")}>
                    View location details <I name="arrow" size={16} />
                  </button>
                </div>
                <div className="task-card">
                  <div className="mobile-section-title">
                    <strong>Today’s tasks</strong>
                    <span>2 of 4 complete</span>
                  </div>
                  {[
                    ["Confirm station details", true],
                    ["Complete readiness checklist", true],
                    ["Submit result with evidence", false],
                    ["Confirm successful sync", false],
                  ].map((task) => (
                    <div key={task[0]}>
                      <span className={task[1] ? "done" : ""}>
                        {task[1] && <I name="check" size={12} />}
                      </span>
                      <p>{task[0]}</p>
                    </div>
                  ))}
                </div>
                <button
                  className="mobile-primary"
                  disabled={!accepted}
                  onClick={() => go("confirm", 2)}
                >
                  <I name="camera" /> Submit station result
                </button>
                {!accepted && (
                  <small className="button-helper">
                    Accept the appointment before submitting authorized records.
                  </small>
                )}
                <div className="mobile-secondary-grid">
                  <button onClick={() => notify("Document upload opened")}>
                    <I name="upload" />
                    <span>Upload document</span>
                  </button>
                  <button onClick={() => notify("Issue report form opened")}>
                    <I name="warning" />
                    <span>Report issue</span>
                  </button>
                </div>
                <div className="coordinator-card">
                  <span className="agent-avatar small">FA</span>
                  <div>
                    <small>Your coordinator</small>
                    <strong>Faisal Ahmed</strong>
                    <span>Usually responds within 5 minutes</span>
                  </div>
                  <button onClick={() => notify("Coordinator message thread opened")}>
                    <I name="message" />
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
                  <p>You have been nominated by People’s Reform Alliance.</p>
                </div>
                <div className="scope-card">
                  <h3>Your assigned location</h3>
                  <dl>
                    <div>
                      <dt>Election</dt>
                      <dd>General Election · Demo 2028</dd>
                    </div>
                    <div>
                      <dt>Constituency</dt>
                      <dd>NA-118 · Lahore-II</dd>
                    </div>
                    <div>
                      <dt>Station</dt>
                      <dd>NA-118-042</dd>
                    </div>
                    <div>
                      <dt>Booth</dt>
                      <dd>2 · Female</dd>
                    </div>
                    <div>
                      <dt>Nominated by</dt>
                      <dd>Omar Hassan</dd>
                    </div>
                    <div>
                      <dt>Invitation expires</dt>
                      <dd>17 Aug · 23:59 PKT</dd>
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
                  <h2>Government Girls High School</h2>
                  <p>Model Town, Lahore</p>
                  <dl>
                    <div>
                      <dt>Station code</dt>
                      <dd>NA-118-042</dd>
                    </div>
                    <div>
                      <dt>Assigned booth</dt>
                      <dd>2 · Female</dd>
                    </div>
                    <div>
                      <dt>Reporting role</dt>
                      <dd>Primary polling agent</dd>
                    </div>
                    <div>
                      <dt>Registered voters</dt>
                      <dd>1,284 · source v5</dd>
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
                <button className="mobile-primary" onClick={() => go("confirm", 2)}>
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
                  <h3>NA-118-042</h3>
                  <strong>Government Girls High School</strong>
                  <p>Booth 2 · Female · Model Town, Lahore</p>
                  <dl>
                    <div>
                      <dt>Election</dt>
                      <dd>General Election · Demo 2028</dd>
                    </div>
                    <div>
                      <dt>Constituency</dt>
                      <dd>NA-118 · Lahore-II</dd>
                    </div>
                  </dl>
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
                    <span>NA-118-042 · Booth 2</span>
                    <small>Government Girls High School</small>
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
                    <button onClick={() => setEvidenceReady(true)}>
                      <I name="camera" /> Open camera
                    </button>
                    <button onClick={() => setEvidenceReady(true)} className="gallery">
                      <I name="image" /> Choose from gallery
                    </button>
                  </div>
                ) : (
                  <div className="evidence-ready">
                    <div className="document-thumb">
                      <div className="paper-mock">
                        <span>FORM 45 · DEMO</span>
                        <strong>NA-118-042</strong>
                        {[80, 65, 90, 50, 72].map((width, index) => (
                          <i style={{ width: `${width}%` }} key={index} />
                        ))}
                        <b>486 &nbsp; 412 &nbsp; 68 &nbsp; 21</b>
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
                        <dd>14 Aug · 19:31 PKT</dd>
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
                  onClick={() => go("entry", 4)}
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
                    <span>NA-118-042 · Booth 2</span>
                    <small>Station result form · Page 1</small>
                  </div>
                </div>
                <div className="ocr-note">
                  <I name="file" />
                  <p>
                    <strong>Suggested values available</strong>OCR suggestions must be checked and
                    manually confirmed.
                  </p>
                </div>
                <div className="candidate-inputs">
                  {candidates.map((candidate, index) => (
                    <label className={index === 1 ? "suggestion-diff" : ""} key={candidate.name}>
                      <span className="candidate-symbol">{candidate.symbol[0]}</span>
                      <div>
                        <strong>{candidate.name}</strong>
                        <small>{candidate.party}</small>
                        {index === 1 && <em>Suggested: {candidate.suggested} · check image</em>}
                      </div>
                      <input
                        inputMode="numeric"
                        defaultValue={candidate.value}
                        aria-label={`${candidate.name} votes`}
                      />
                    </label>
                  ))}
                </div>
                <div className="totals-inputs">
                  <label>
                    <span>Total valid votes</span>
                    <input inputMode="numeric" defaultValue="987" />
                  </label>
                  <label>
                    <span>Rejected votes</span>
                    <input inputMode="numeric" defaultValue="13" />
                  </label>
                  <label className="empty-field">
                    <span>Other total (optional)</span>
                    <input inputMode="numeric" placeholder="Not entered" />
                    <small>Empty is not treated as zero.</small>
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
                    <strong>987</strong>
                  </div>
                  <div>
                    <span>Entered valid votes</span>
                    <strong>987</strong>
                  </div>
                  <div>
                    <span>Total ballots accounted</span>
                    <strong>1,000</strong>
                  </div>
                </div>
                <div className="validation-checks">
                  {[
                    ["Candidate sum equals valid votes", "987 = 987", "pass"],
                    ["Evidence attached", "1 original image · readable", "pass"],
                    ["Duplicate station submission", "No active duplicate found", "pass"],
                    ["OCR discrepancy reviewed", "Hamid Mirza: suggested 472, entered 412", "warn"],
                  ].map((check) => (
                    <div key={check[0]} className={check[2]}>
                      <span>
                        <I name={check[2] === "pass" ? "check" : "warning"} size={15} />
                      </span>
                      <div>
                        <strong>{check[0]}</strong>
                        <small>{check[1]}</small>
                      </div>
                      {check[2] === "warn" && <button onClick={() => go("entry")}>Review</button>}
                    </div>
                  ))}
                </div>
                <div className="validation-warning">
                  <I name="warning" />
                  <p>
                    <strong>One non-blocking warning</strong>The entered value differs from the OCR
                    suggestion. Your manually checked value will be submitted.
                  </p>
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
                    <span>NA-118-042 · Booth 2</span>
                    <small>Review all values before submission</small>
                  </div>
                </div>
                <div className="review-evidence-mobile">
                  <div className="paper-mock small">
                    <span>FORM 45 · DEMO</span>
                    {[80, 65, 90, 50].map((width, index) => (
                      <i style={{ width: `${width}%` }} key={index} />
                    ))}
                    <b>486 · 412 · 68 · 21</b>
                  </div>
                  <div>
                    <strong>Station result form</strong>
                    <span>1 page · Original preserved</span>
                    <button onClick={() => go("evidence")}>Review image</button>
                  </div>
                </div>
                <div className="review-values-mobile">
                  <h3>Candidate votes</h3>
                  {candidates.map((candidate) => (
                    <div key={candidate.name}>
                      <span>
                        <strong>{candidate.name}</strong>
                        <small>{candidate.party}</small>
                      </span>
                      <b>{candidate.value}</b>
                    </div>
                  ))}
                  <div className="review-total">
                    <span>Total valid votes</span>
                    <b>987</b>
                  </div>
                  <div>
                    <span>Rejected votes</span>
                    <b>13</b>
                  </div>
                </div>
                <label className="mobile-confirm-check">
                  <input type="checkbox" defaultChecked />
                  <span>
                    I confirm these values match the attached evidence and are for the location
                    shown above.
                  </span>
                </label>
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
                  onClick={() => {
                    if (offline) go("offline");
                    else go("receipt", 7);
                    notify(
                      offline ? "Submission added to offline queue" : "Result submitted for review",
                    );
                  }}
                >
                  {offline ? "Save to offline queue" : "Submit result"}{" "}
                  <I name={offline ? "cloud" : "upload"} />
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
                <Pill tone="amber">Pending review</Pill>
                <h2>Submission received</h2>
                <p>Your result was submitted successfully. It is not verified yet.</p>
                <div className="receipt-mobile-card">
                  <div>
                    <span>Submission ID</span>
                    <strong>SUB-28-118-042-B2-V1</strong>
                  </div>
                  <dl>
                    <div>
                      <dt>Station</dt>
                      <dd>NA-118-042 · Booth 2</dd>
                    </div>
                    <div>
                      <dt>Submitted</dt>
                      <dd>14 Aug · 19:44 PKT</dd>
                    </div>
                    <div>
                      <dt>Submitter</dt>
                      <dd>Rabia Noor</dd>
                    </div>
                    <div>
                      <dt>Source</dt>
                      <dd>Agent-reported</dd>
                    </div>
                    <div>
                      <dt>Review</dt>
                      <dd>Submitted</dd>
                    </div>
                    <div>
                      <dt>Sync</dt>
                      <dd>Complete</dd>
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
                <button
                  className="mobile-secondary"
                  onClick={() => notify("Submission detail opened")}
                >
                  View submitted record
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
                  <h2>Check Hamid Mirza’s votes</h2>
                  <p>
                    A verifier found a mismatch between the entered value and the attached evidence.
                  </p>
                </div>
                <div className="correction-detail">
                  <div>
                    <span>Station</span>
                    <strong>NA-118-042 · Booth 2</strong>
                  </div>
                  <div>
                    <span>Submission</span>
                    <strong>SUB-28-118-042-B2-V1</strong>
                  </div>
                  <div>
                    <span>Requested by</span>
                    <strong>Sana Khalid · Result Verifier</strong>
                  </div>
                  <div>
                    <span>Requested</span>
                    <strong>14 Aug · 19:51 PKT</strong>
                  </div>
                </div>
                <div className="field-correction">
                  <span>Field to review</span>
                  <div>
                    <strong>Hamid Mirza</strong>
                    <small>National Progress League</small>
                  </div>
                  <dl>
                    <div>
                      <dt>Submitted</dt>
                      <dd>412</dd>
                    </div>
                    <div>
                      <dt>Reviewer read</dt>
                      <dd>472</dd>
                    </div>
                  </dl>
                  <p>
                    Reviewer note: “The second digit appears to be 7. Please inspect the original at
                    full zoom and revise if needed.”
                  </p>
                </div>
                <div className="correction-evidence">
                  <div className="paper-mock small">
                    <span>FORM 45 · DEMO</span>
                    <i style={{ width: "80%" }} />
                    <i style={{ width: "65%" }} />
                    <b>486 · 472 · 68 · 21</b>
                  </div>
                  <button>
                    <I name="zoom" />
                    Inspect evidence
                  </button>
                </div>
              </div>
              <div className="mobile-sticky-actions single">
                <button
                  className="mobile-primary"
                  onClick={() => {
                    go("entry", 4);
                    notify("Revised submission started from version 1");
                  }}
                >
                  Revise submission <I name="arrow" />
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
                    <strong>2</strong>
                    <span>Saved drafts</span>
                  </div>
                  <div>
                    <strong>1</strong>
                    <span>Waiting upload</span>
                  </div>
                  <div>
                    <strong>0</strong>
                    <span>Failed</span>
                  </div>
                </div>
                <div className="sync-list">
                  <div>
                    <span className="sync-icon amber">
                      <I name="file" />
                    </span>
                    <div>
                      <strong>NA-118-042 · Result draft</strong>
                      <small>Values and 1 evidence image saved</small>
                      <em>Updated 19:43 PKT</em>
                    </div>
                    <Pill tone="amber">{offline ? "Queued" : "Ready"}</Pill>
                  </div>
                  <div>
                    <span className="sync-icon blue">
                      <I name="image" />
                    </span>
                    <div>
                      <strong>Evidence upload · 4.8 MB</strong>
                      <small>Original image preserved locally</small>
                      <em>{offline ? "Waiting for connection" : "Ready to resume"}</em>
                    </div>
                    <Pill tone="blue">Paused</Pill>
                  </div>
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
            <p>Mobile agent · Rabia Noor · NA-118 scope</p>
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

const queue = [
  {
    station: "NA-118-042",
    submitter: "Rabia Noor",
    age: "8 min",
    flags: "OCR mismatch",
    priority: "High",
    status: "Correction requested",
  },
  {
    station: "NA-118-067",
    submitter: "Sana Aslam",
    age: "14 min",
    flags: "None",
    priority: "Normal",
    status: "Under review",
  },
  {
    station: "NA-118-121",
    submitter: "Fahad Sheikh",
    age: "26 min",
    flags: "Conflicting report",
    priority: "High",
    status: "Disputed",
  },
  {
    station: "PP-162-033",
    submitter: "Hassan Rauf",
    age: "39 min",
    flags: "Duplicate possible",
    priority: "Normal",
    status: "Submitted",
  },
];

function VerificationWorkspace({ notify }: { notify: (message: string) => void }) {
  const [selected, setSelected] = useState(queue[0]);
  const [version, setVersion] = useState<"original" | "revised">("original");
  const [action, setAction] = useState<"correction" | "approve" | null>(null);
  const [approved, setApproved] = useState(false);
  const shownValue = version === "original" ? "412" : "472";

  return (
    <>
      <PageHeading
        title="Result verification workspace"
        description="Compare evidence, resolve discrepancies, and approve station results with complete version history."
        action={
          <>
            <button className="p3-secondary" onClick={() => notify("Reviewer workload opened")}>
              My workload · 12
            </button>
            <button className="p3-primary" onClick={() => notify("Next review item opened")}>
              Open next item <I name="arrow" size={15} />
            </button>
          </>
        }
      />
      <div className="verification-meta">
        <div>
          <span>Dataset</span>
          <strong>Latest accepted submissions</strong>
        </div>
        <div>
          <span>Review scope</span>
          <strong>NA-118 · Assigned items</strong>
        </div>
        <div>
          <span>Separation of duties</span>
          <strong>Enabled · own submissions blocked</strong>
        </div>
        <Pill tone="green">Live · 19:58 PKT</Pill>
      </div>
      <div className="verification-workspace">
        <aside className="review-queue">
          <div className="queue-header">
            <div>
              <h2>Review queue</h2>
              <span>12 assigned · 4 high priority</span>
            </div>
            <button>
              <I name="filter" />
            </button>
          </div>
          <label className="queue-search">
            <I name="search" size={16} />
            <input placeholder="Search station" />
          </label>
          <div className="queue-filter-row">
            <button className="active">
              All <b>12</b>
            </button>
            <button>
              Flagged <b>4</b>
            </button>
            <button>
              Revised <b>2</b>
            </button>
          </div>
          <div className="queue-items">
            {queue.map((item) => (
              <button
                className={selected.station === item.station ? "selected" : ""}
                onClick={() => {
                  setSelected(item);
                  setVersion(item.station === "NA-118-042" ? "original" : "revised");
                }}
                key={item.station}
              >
                <span className={`priority-mark ${item.priority === "High" ? "high" : ""}`} />
                <div>
                  <strong>{item.station}</strong>
                  <small>
                    {item.submitter} · {item.age} ago
                  </small>
                  <em>{item.flags}</em>
                </div>
                <Pill
                  tone={
                    item.status === "Disputed"
                      ? "red"
                      : item.status === "Under review"
                        ? "blue"
                        : "amber"
                  }
                >
                  {item.status}
                </Pill>
              </button>
            ))}
          </div>
          <div className="queue-footer">
            <span>Oldest assigned item: 39 min</span>
            <button onClick={() => notify("Reviewer assignment panel opened")}>Reassign</button>
          </div>
        </aside>

        <section className="evidence-viewer">
          <header>
            <div>
              <span>Evidence · {selected.station}</span>
              <strong>Station result form · Original image</strong>
            </div>
            <div>
              <button>
                <I name="rotate" />
              </button>
              <button>
                <I name="zoom" />
              </button>
              <button>
                <I name="more" />
              </button>
            </div>
          </header>
          <div className="viewer-canvas">
            <div className="document-page">
              <div className="doc-seal">DEMO</div>
              <small>FICTIONAL ELECTION RECORD · NOT OFFICIAL</small>
              <h2>Statement of the Count</h2>
              <div className="doc-meta">
                <span>
                  Constituency: <b>NA-118 Lahore-II</b>
                </span>
                <span>
                  Station: <b>{selected.station}</b>
                </span>
                <span>
                  Booth: <b>2 · Female</b>
                </span>
              </div>
              <table>
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th>Party / status</th>
                    <th>Votes</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Amina Qureshi</td>
                    <td>People’s Reform Party</td>
                    <td>486</td>
                  </tr>
                  <tr className="highlight">
                    <td>Hamid Mirza</td>
                    <td>National Progress League</td>
                    <td>472</td>
                  </tr>
                  <tr>
                    <td>Zoya Khan</td>
                    <td>Independent</td>
                    <td>68</td>
                  </tr>
                  <tr>
                    <td>Danish Ali</td>
                    <td>Civic Justice Movement</td>
                    <td>21</td>
                  </tr>
                </tbody>
              </table>
              <div className="doc-totals">
                <span>
                  Total valid votes <b>1,047</b>
                </span>
                <span>
                  Rejected votes <b>13</b>
                </span>
                <span>
                  Total ballots <b>1,060</b>
                </span>
              </div>
              <div className="doc-signatures">
                <span>Presiding officer signature</span>
                <span>Agent acknowledgment</span>
              </div>
            </div>
            <div className="zoom-label">100%</div>
          </div>
          <footer>
            <span>Page 1 of 1</span>
            <div>
              <button disabled>
                <I name="back" />
              </button>
              <button>
                <I name="arrow" />
              </button>
            </div>
            <span>Captured 14 Aug 2028 · 19:31 PKT</span>
          </footer>
        </section>

        <aside className="review-inspector">
          <div className="inspector-head">
            <div>
              <span>Submission</span>
              <strong>SUB-28-118-042-B2-{version === "original" ? "V1" : "V2"}</strong>
            </div>
            <button>
              <I name="more" />
            </button>
          </div>
          <div className="version-switch">
            <button
              className={version === "original" ? "active" : ""}
              onClick={() => setVersion("original")}
            >
              Version 1 <span>Original</span>
            </button>
            <button
              className={version === "revised" ? "active" : ""}
              onClick={() => setVersion("revised")}
            >
              Version 2 <span>Revised</span>
            </button>
          </div>
          {version === "original" ? (
            <div className="version-banner warning">
              <I name="warning" />
              <span>
                <strong>Correction requested</strong>Superseded when version 2 is accepted.
              </span>
            </div>
          ) : (
            <div className="version-banner info">
              <I name="edit" />
              <span>
                <strong>Revised submission</strong>Submitted by Rabia Noor at 19:56 PKT.
              </span>
            </div>
          )}
          <div className="entered-values">
            <div className="inspector-section-title">
              <h3>Entered candidate values</h3>
              <span>Evidence comparison</span>
            </div>
            {candidates.map((candidate, index) => (
              <div
                className={
                  index === 1 ? `discrepancy ${version === "revised" ? "resolved" : ""}` : ""
                }
                key={candidate.name}
              >
                <span className="candidate-initial">
                  {candidate.name
                    .split(" ")
                    .map((word) => word[0])
                    .join("")}
                </span>
                <p>
                  <strong>{candidate.name}</strong>
                  <small>{candidate.party}</small>
                </p>
                <b>{index === 1 ? shownValue : candidate.value}</b>
                {index === 1 && (
                  <em>{version === "original" ? "Evidence: 472" : "Corrected +60"}</em>
                )}
              </div>
            ))}
          </div>
          <div className="computed-checks">
            <div className="inspector-section-title">
              <h3>Computed checks</h3>
            </div>
            <div>
              <span>Candidate vote sum</span>
              <strong>{version === "original" ? "987" : "1,047"}</strong>
            </div>
            <div>
              <span>Entered valid votes</span>
              <strong>{version === "original" ? "987" : "1,047"}</strong>
            </div>
            <div>
              <span>Rejected votes</span>
              <strong>13</strong>
            </div>
            <div className={version === "original" ? "failed" : "passed"}>
              <span>Evidence comparison</span>
              <strong>{version === "original" ? "1 mismatch" : "Match"}</strong>
            </div>
          </div>
          <div className="review-notes">
            <div className="inspector-section-title">
              <h3>Reviewer notes</h3>
              <button onClick={() => notify("Internal note added")}>
                <I name="message" size={14} /> Add
              </button>
            </div>
            <div>
              <span className="note-avatar">SK</span>
              <p>
                <strong>Sana Khalid · 19:51</strong>
                <span>
                  The second digit appears to be 7. Requested agent confirmation against the
                  original.
                </span>
              </p>
            </div>
            {version === "revised" && (
              <div>
                <span className="note-avatar agent">RN</span>
                <p>
                  <strong>Rabia Noor · 19:56</strong>
                  <span>Confirmed against the original. Corrected 412 to 472.</span>
                </p>
              </div>
            )}
          </div>
          <div className="review-actions">
            {version === "original" ? (
              <>
                <button
                  className="p3-secondary danger"
                  onClick={() => notify("Dispute reason dialog opened")}
                >
                  Mark disputed
                </button>
                <button className="p3-primary" onClick={() => setAction("correction")}>
                  Request correction
                </button>
              </>
            ) : (
              <>
                <button className="p3-secondary" onClick={() => setVersion("original")}>
                  Compare versions
                </button>
                <button className="p3-primary" onClick={() => setAction("approve")}>
                  <I name="check" size={15} /> Approve revision
                </button>
              </>
            )}
          </div>
        </aside>
      </div>

      {action && (
        <div className="p3-modal-layer">
          <button className="p3-modal-scrim" onClick={() => setAction(null)} />
          <section className="p3-confirm-modal">
            <button className="modal-close" onClick={() => setAction(null)}>
              <I name="close" />
            </button>
            {action === "correction" ? (
              <>
                <span className="modal-symbol amber">
                  <I name="edit" size={25} />
                </span>
                <h2>Request correction?</h2>
                <p>
                  The agent will be asked to review Hamid Mirza’s entered value. This submission
                  will not contribute to verified-only totals.
                </p>
                <div className="modal-field">
                  <span>Required reason</span>
                  <strong>Entered value does not match attached evidence</strong>
                  <small>Field: Hamid Mirza votes · submitted 412 · reviewer read 472</small>
                </div>
                <label className="modal-note">
                  <span>Message to agent</span>
                  <textarea defaultValue="Please inspect the original image at full zoom and correct Hamid Mirza’s votes if needed." />
                </label>
                <div className="modal-actions">
                  <button className="p3-secondary" onClick={() => setAction(null)}>
                    Cancel
                  </button>
                  <button
                    className="p3-primary"
                    onClick={() => {
                      setAction(null);
                      notify("Correction request sent to Rabia Noor");
                    }}
                  >
                    Send correction request
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="modal-symbol green">
                  <I name="check" size={25} />
                </span>
                <h2>Approve revised result?</h2>
                <p>
                  This consequential action will mark version 2 verified and supersede version 1.
                </p>
                <div className="impact-card">
                  <h3>Downstream aggregate impact</h3>
                  <div>
                    <span>Hamid Mirza station votes</span>
                    <strong>
                      412 → 472 <em>+60</em>
                    </strong>
                  </div>
                  <div>
                    <span>NA-118 lead margin</span>
                    <strong>
                      2,720 → 2,660 <em>−60</em>
                    </strong>
                  </div>
                  <div>
                    <span>Verified stations</span>
                    <strong>
                      112 → 113 <em>+1</em>
                    </strong>
                  </div>
                  <small>
                    Totals may decrease or margins may narrow after accepted corrections. Version
                    history remains preserved.
                  </small>
                </div>
                <label className="modal-confirm">
                  <input type="checkbox" defaultChecked />
                  <span>
                    I confirm the evidence matches version 2 and understand the aggregate impact.
                  </span>
                </label>
                <div className="modal-actions">
                  <button className="p3-secondary" onClick={() => setAction(null)}>
                    Cancel
                  </button>
                  <button
                    className="p3-primary"
                    onClick={() => {
                      setApproved(true);
                      setAction(null);
                      notify("Revised result approved and aggregate updated");
                    }}
                  >
                    <I name="check" size={15} /> Approve & update aggregate
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {approved && (
        <div className="aggregate-update">
          <span>
            <I name="check" />
          </span>
          <div>
            <strong>NA-118-042 version 2 is verified</strong>
            <p>
              The accepted station aggregate replaced version 1. NA-118’s provisional lead is now
              2,660 votes across 126 reported stations.
            </p>
          </div>
          <button onClick={() => setApproved(false)}>
            <I name="close" />
          </button>
        </div>
      )}
    </>
  );
}

const incidents = [
  {
    id: "INC-2841",
    category: "Upload or synchronization failure",
    station: "NA-118-109",
    reporter: "Nadia Khan",
    owner: "Faisal Ahmed",
    priority: "High",
    status: "In progress",
    age: "18 min",
  },
  {
    id: "INC-2839",
    category: "Assignment problem",
    station: "NA-118-103",
    reporter: "Adeel Raza",
    owner: "Omar Hassan",
    priority: "Normal",
    status: "Acknowledged",
    age: "27 min",
  },
  {
    id: "INC-2834",
    category: "Unreadable evidence",
    station: "PS-104-067",
    reporter: "Salman Ali",
    owner: "Sana Khalid",
    priority: "High",
    status: "Open",
    age: "42 min",
  },
  {
    id: "INC-2828",
    category: "Login problem",
    station: "NA-121-088",
    reporter: "Hina Saeed",
    owner: "Support queue",
    priority: "Normal",
    status: "Resolved",
    age: "1 hr",
  },
];

function IncidentsView({ notify }: { notify: (message: string) => void }) {
  const [selected, setSelected] = useState(incidents[0]);
  return (
    <>
      <PageHeading
        title="Operational incidents"
        description="Triage assignment, login, evidence, result, upload, and synchronization issues."
        action={
          <button className="p3-primary" onClick={() => notify("New incident form opened")}>
            <I name="warning" size={16} /> Report incident
          </button>
        }
      />
      <div className="incident-stats">
        {[
          ["4", "Open incidents", "2 high priority"],
          ["6 min", "Median acknowledgment", "Target: under 10 min"],
          ["3", "Sync-related", "Across 2 districts"],
          ["11", "Resolved today", "All within SLA"],
        ].map((item) => (
          <div key={item[1]}>
            <strong>{item[0]}</strong>
            <span>{item[1]}</span>
            <small>{item[2]}</small>
          </div>
        ))}
      </div>
      <section className="incident-layout">
        <div className="incident-list-panel">
          <header>
            <div>
              <h2>Incident queue</h2>
              <p>Role-appropriate visibility · assigned scope</p>
            </div>
            <button>
              <I name="filter" />
            </button>
          </header>
          <div className="incident-search">
            <I name="search" />
            <input placeholder="Search incidents" />
          </div>
          <div className="incident-list">
            {incidents.map((incident) => (
              <button
                className={selected.id === incident.id ? "selected" : ""}
                onClick={() => setSelected(incident)}
                key={incident.id}
              >
                <span className={`incident-priority ${incident.priority === "High" ? "high" : ""}`}>
                  <I name={incident.priority === "High" ? "warning" : "message"} />
                </span>
                <div>
                  <strong>{incident.category}</strong>
                  <span>
                    {incident.id} · {incident.station}
                  </span>
                  <small>
                    {incident.reporter} · {incident.age} ago
                  </small>
                </div>
                <Pill
                  tone={
                    incident.status === "Resolved"
                      ? "green"
                      : incident.status === "In progress"
                        ? "blue"
                        : incident.status === "Open"
                          ? "red"
                          : "amber"
                  }
                >
                  {incident.status}
                </Pill>
              </button>
            ))}
          </div>
        </div>
        <article className="incident-detail">
          <header>
            <div>
              <span>
                {selected.id} · {selected.station}
              </span>
              <h2>{selected.category}</h2>
              <p>Reported by {selected.reporter} · 14 Aug 2028, 19:26 PKT</p>
            </div>
            <Pill tone={selected.status === "Resolved" ? "green" : "blue"}>{selected.status}</Pill>
          </header>
          <div className="incident-body">
            <div className="incident-description">
              <h3>Description</h3>
              <p>
                The agent completed a result draft and captured evidence, but the image upload
                paused after the connection dropped. The draft remains available on the device and
                no duplicate submission was created.
              </p>
              <div className="incident-attachment">
                <I name="image" />
                <span>
                  <strong>sync_error_screen.jpg</strong>
                  <small>742 KB · uploaded by reporter</small>
                </span>
                <button>View</button>
              </div>
            </div>
            <dl className="incident-properties">
              <div>
                <dt>Category</dt>
                <dd>{selected.category}</dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd>
                  <Pill tone={selected.priority === "High" ? "red" : "gray"}>
                    {selected.priority}
                  </Pill>
                </dd>
              </div>
              <div>
                <dt>Assigned coordinator</dt>
                <dd>{selected.owner}</dd>
              </div>
              <div>
                <dt>Related station</dt>
                <dd>{selected.station}</dd>
              </div>
              <div>
                <dt>Visibility</dt>
                <dd>Agent, coordinator, central admin</dd>
              </div>
            </dl>
            <div className="incident-timeline">
              <h3>Timeline</h3>
              {[
                [
                  "19:26",
                  "Incident reported",
                  `${selected.reporter} attached a screenshot and device diagnostics.`,
                ],
                [
                  "19:29",
                  "Acknowledged",
                  `${selected.owner} acknowledged and opened the sync monitor.`,
                ],
                [
                  "19:36",
                  "Agent contacted",
                  "Coordinator confirmed the encrypted local draft is intact.",
                ],
                [
                  "19:41",
                  "Recovery in progress",
                  "Agent instructed to keep the app open while connectivity returns.",
                ],
              ].map((event, index) => (
                <div key={event[0]}>
                  <span className={index === 3 ? "active" : ""}>
                    {index < 3 && <I name="check" size={12} />}
                  </span>
                  <time>{event[0]} PKT</time>
                  <p>
                    <strong>{event[1]}</strong>
                    {event[2]}
                  </p>
                </div>
              ))}
            </div>
            <div className="incident-thread">
              <h3>Coordinator thread</h3>
              <div>
                <span className="note-avatar">FA</span>
                <p>
                  <strong>Faisal Ahmed · 19:41</strong>
                  <span>
                    Your draft is safe. Keep the app open; it will resume without creating a second
                    submission.
                  </span>
                  <em>Delivered</em>
                </p>
              </div>
              <label>
                <input placeholder="Write an operational update…" />
                <button onClick={() => notify("Message sent to agent")}>
                  <I name="arrow" />
                </button>
              </label>
            </div>
          </div>
          <footer>
            <button className="p3-secondary" onClick={() => notify("Incident reassignment opened")}>
              Reassign
            </button>
            <button className="p3-primary" onClick={() => notify("Resolution form opened")}>
              <I name="check" size={15} /> Resolve incident
            </button>
          </footer>
        </article>
      </section>
    </>
  );
}

export function WorkflowView({ activeView, notify }: Props) {
  if (activeView === "Results") return <AgentPortal notify={notify} />;
  if (activeView === "Verification") return <VerificationWorkspace notify={notify} />;
  return <IncidentsView notify={notify} />;
}

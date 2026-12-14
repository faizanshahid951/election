import { lazy, Suspense, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuthLayout } from "./AuthLayout";
import { AuthModal } from "./AuthModal";
import { clearLogoutHome, logoutHomePending, useAuth } from "./AuthContext";
import { armOverviewCountUp } from "./overviewCountUp";
import { CandidatePortal, CandidateProfile } from "./CandidatePortal";
import { OverviewDashboard } from "./OverviewDashboard";
import { PartyAdminPortal } from "./PartyAdminPortal";
import { SuperAdminPortal } from "./SuperAdminPortal";
import { useShell } from "./AppShell";
import { AuthLoading } from "./NotFound";
import { ROLE_HOME, safeNext, type Role } from "./routing";
import { SetupBadge } from "./ui";

const OperationsView = lazy(() =>
  import("./Operations").then((module) => ({ default: module.OperationsView })),
);

export function HomeRedirect() {
  const { user, ready } = useAuth();
  if (!ready) return <AuthLoading />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <Navigate to={ROLE_HOME[user.role]} replace />;
}

export function LegacyActivateRedirect() {
  const [params] = useSearchParams();
  const token = params.get("activate") || params.get("token") || "";
  const role = params.get("role") || "";
  const search = new URLSearchParams();
  if (token) search.set("token", token);
  if (role) search.set("role", role);
  return <Navigate to={`/activate?${search.toString()}`} replace />;
}

export function PublicAuthPage() {
  const { user, ready, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [toast, setToast] = useState("");
  const [forceHome] = useState(() => logoutHomePending());
  if (!ready) return <AuthLoading />;
  if (user && location.pathname === "/login") {
    if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
    return <Navigate to={forceHome ? ROLE_HOME[user.role] : safeNext(params.get("next"), user.role)} replace />;
  }
  const notify = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  };
  const screen = authScreen(location.pathname);
  return (
    <>
      <AuthModal
        key={location.pathname}
        screen={screen}
        notify={notify}
        onSuccess={(nextUser) => {
          if (forceHome) clearLogoutHome();
          if (nextUser.role === "PARTY_ADMIN" || nextUser.role === "CANDIDATE") armOverviewCountUp();
          setUser(nextUser);
          if (nextUser.mustChangePassword) {
            navigate("/change-password", { replace: true });
            return;
          }
          notify(`Signed in as ${nextUser.fullName} (${nextUser.role})`);
          const destination = forceHome ? ROLE_HOME[nextUser.role] : safeNext(params.get("next"), nextUser.role);
          navigate(destination, { replace: true });
        }}
      />
      {toast ? (
        <aside className="toast" role="status" aria-live="polite">
          {toast}
        </aside>
      ) : null}
    </>
  );
}

function authScreen(pathname: string) {
  if (pathname === "/activate" || pathname === "/invitation/accept") return "activate" as const;
  return "signin" as const;
}

export function PublicCandidateRegistrationClosed() {
  return (
    <AuthLayout
      title="Public registration is closed"
      subtitle="Accounts are created by an authorized Super Admin, Party Admin, or Candidate. If you already have credentials, sign in. If you need an account, contact your party."
    >
      <Link className="ec-auth-submit" to="/login">
        Sign in
      </Link>
    </AuthLayout>
  );
}

export function RegistrationStatusPage() {
  const location = useLocation();
  const message =
    (location.state as { message?: string } | null)?.message ||
    "Your registration request was submitted. After an authorized approver accepts it, sign in with the email and password you registered.";
  return (
    <AuthLayout title="Registration submitted" subtitle={message}>
      <Link className="ec-auth-submit" to="/login">
        Go to sign in
      </Link>
    </AuthLayout>
  );
}

export function ProfilePage() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.role === "CANDIDATE") return <CandidateProfile user={user} />;
  if (user.role === "POLLING_AGENT") {
    return (
      <section className="agent-vote-page" aria-labelledby="agent-profile-title">
        <header className="agent-vote-intro">
          <p className="agent-vote-kicker">Account</p>
          <h1 id="agent-profile-title">Agent profile</h1>
          <p>Signed-in identity from the server session. Candidate and station assignment appear on the vote form.</p>
        </header>
        <dl className="agent-profile-facts">
          <div>
            <dt>Agent name</dt>
            <dd>{user.fullName}</dd>
          </div>
          <div>
            <dt>Political party</dt>
            <dd>{user.organizationName || "—"}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </div>
          {user.username ? (
            <div>
              <dt>Username</dt>
              <dd>{user.username}</dd>
            </div>
          ) : null}
          <div>
            <dt>Role</dt>
            <dd>Polling agent</dd>
          </div>
          <div>
            <dt>Account status</dt>
            <dd>{user.status}</dd>
          </div>
        </dl>
        <Link className="button secondary" to="/agent/submit-votes">
          Back to vote submission
        </Link>
      </section>
    );
  }
  const roleLabel = user.role === "SUPER_ADMIN" ? "Super Admin" : "Party Admin";
  const statusLabel = user.status === "ACTIVE" ? "Active" : user.status === "INVITED" ? "Pending setup" : user.status === "SUSPENDED" ? "Suspended" : user.status === "DEACTIVATED" ? "Deactivated" : user.status;
  const statusTone = user.status === "ACTIVE" ? "green" : user.status === "INVITED" ? "amber" : user.status === "SUSPENDED" || user.status === "DEACTIVATED" ? "red" : "gray";
  return (
    <section className="ops-panel sa-portal account-profile" aria-labelledby="account-profile-title">
      <div className="sa-portal-head">
        <div>
          <h2 id="account-profile-title">Profile</h2>
          <p>This is the account you are signed in with. Change the password from the account menu.</p>
        </div>
      </div>
      <div className="account-profile-body">
        <div className="account-profile-identity">
          <strong>{user.fullName}</strong>
          <span>{user.email}</span>
          <div className="account-profile-badges">
            <SetupBadge tone="gray">{roleLabel}</SetupBadge>
            <SetupBadge tone={statusTone}>{statusLabel}</SetupBadge>
          </div>
          <p>
            <span>Organization</span>
            {user.organizationName || "Platform"}
          </p>
        </div>
      </div>
    </section>
  );
}

type PortalMode =
  | "dashboard"
  | "parties"
  | "candidate-requests"
  | "create-candidate"
  | "create-party"
  | "create-agent"
  | "agents";

export function RoleDashboard({ role, portal }: { role: Role; portal?: PortalMode }) {
  const { notify, live, liveError } = useShell();
  const params = useParams();
  const overview =
    role === "SUPER_ADMIN" ? <OverviewDashboard live={live as never} liveError={liveError} /> : null;
  if (role === "SUPER_ADMIN") {
    if (!portal) return overview;
    return (
      <SuperAdminPortal
        notify={notify}
        mode={portal === "create-party" ? "create-party" : "parties"}
        selectedPartyId={params.partyId}
        selectedUserId={params.userId}
      />
    );
  }
  if (role === "PARTY_ADMIN") {
    const paMode =
      portal === "candidate-requests" || portal === "create-candidate" || portal === "agents" ? portal : "dashboard";
    return <PartyAdminPortal notify={notify} mode={paMode} />;
  }
  const candMode = portal === "agents" || portal === "create-agent" ? portal : "dashboard";
  return <CandidatePortal notify={notify} mode={candMode} selectedAgentId={params.agentId} />;
}

export function OpsPage({
  view,
  stationMode,
  mode,
}: {
  view: string;
  stationMode?: string;
  mode?: "create";
}) {
  const { notify } = useShell();
  const params = useParams();
  return (
    <Suspense
      fallback={
        <div className="route-loading">
          <span />
          <strong>Loading operational workspace…</strong>
        </div>
      }
    >
      <OperationsView
        activeView={view}
        notify={notify}
        selectedId={params.electionId || params.constituencyId || params.candidateId || params.stationId || params.submissionId}
        stationMode={stationMode}
        mode={mode}
        stationId={params.stationId}
      />
    </Suspense>
  );
}


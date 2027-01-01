import { lazy, Suspense, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuthLayout } from "./features/auth/AuthLayout";
import { AuthModal } from "./features/auth/AuthModal";
import { clearLogoutHome, logoutHomePending, useAuth } from "./app/providers/AuthContext";
import { armOverviewCountUp } from "./shared/components/overviewCountUp";
import { armChartEntrance } from "./features/party-admin/overview/PartyHalqaMarginChart";
import { CandidatePortal } from "./features/candidate/CandidatePortal";
import { OverviewDashboard } from "./features/super-admin/OverviewDashboard";
import { PartyAdminPortal } from "./features/party-admin/PartyAdminPortal";
import { SuperAdminPortal } from "./features/super-admin/SuperAdminPortal";
import { useShell } from "./app/layout/shellContext";
import { AuthLoading } from "./app/routing/NotFound";
import { ROLE_HOME, safeNext, type Role } from "./app/routing/routing";
import { AccountProfile } from "./app/pages/AccountProfile";
import { sharedText } from "./shared/language/sharedLabels";
import { pageDir } from "./shared/language/uiText";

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
          if (nextUser.role === "PARTY_ADMIN") armChartEntrance();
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
  const { language } = useShell();
  if (!user) return null;
  return <AccountProfile user={user} language={language} />;
}

type PortalMode =
  | "dashboard"
  | "parties"
  | "candidate-requests"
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
    const paMode = portal === "candidate-requests" ? portal : "dashboard";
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
  const { notify, language } = useShell();
  const params = useParams();
  return (
    <Suspense
      fallback={
        <div className="route-loading" dir={pageDir(language)}>
          <span />
          <strong>{sharedText(language).loadingWorkspace}</strong>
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


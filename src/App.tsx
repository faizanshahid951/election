import { Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { AppShell } from "./app/layout/AppShell";
import {
  HomeRedirect,
  LegacyActivateRedirect,
  OpsPage,
  ProfilePage,
  PublicAuthPage,
  PublicCandidateRegistrationClosed,
  RegistrationStatusPage,
  RoleDashboard,
} from "./pages";
import { AccountSetupPage, ChangePasswordPage, ForgotPasswordPage, PasswordResetSuccessPage, ResetPasswordPage } from "./features/auth/AuthPasswordPages";
import { AgentSubmitVotesPage } from "./features/agent/AgentSubmitVotesPage";
import { ContestantWorkspace } from "./features/party-admin/ContestantWorkspace";
import { HalqaDetailPage } from "./features/results/HalqaDetailPage";
import { PartyReportingPage } from "./features/party-admin/reporting/PartyReportingPage";
import { NotFound, Unauthorized } from "./app/routing/NotFound";
import { RequireAuth, RequireRole } from "./app/routing/RequireAuth";
import { RouteError } from "./app/routing/RouteError";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<PublicAuthPage />} />
      <Route path="/request-access" element={<Navigate to="/login" replace />} />
      <Route path="/register/party-admin" element={<PublicCandidateRegistrationClosed />} />
      <Route path="/register/candidate" element={<PublicCandidateRegistrationClosed />} />
      <Route path="/register/agent" element={<PublicCandidateRegistrationClosed />} />
      <Route path="/activate" element={<PublicAuthPage />} />
      <Route path="/invitation/accept" element={<PublicAuthPage />} />
      <Route path="/activate-invite" element={<LegacyActivateRedirect />} />
      <Route path="/registration/status" element={<RegistrationStatusPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/account-setup" element={<AccountSetupPage />} />
      <Route path="/password-reset/success" element={<PasswordResetSuccessPage />} />
      <Route path="/change-password" element={<ChangePasswordPage />} />
      <Route path="/403" element={<Unauthorized />} />
      <Route path="/" element={<HomeOrLegacy />} />

      <Route element={<RequireAuth />} errorElement={<RouteError />}>
        <Route element={<AppShell />}>
          <Route path="super-admin" element={<RequireRole roles={["SUPER_ADMIN"]} />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<RoleDashboard role="SUPER_ADMIN" />} />
            <Route path="parties" element={<RoleDashboard role="SUPER_ADMIN" portal="parties" />} />
            <Route path="parties/create" element={<RoleDashboard role="SUPER_ADMIN" portal="create-party" />} />
            <Route path="parties/:partyId" element={<RoleDashboard role="SUPER_ADMIN" portal="parties" />} />
            <Route path="party-admins" element={<Navigate to="/super-admin/parties" replace />} />
            <Route path="party-admins/requests" element={<Navigate to="/super-admin/parties" replace />} />
            <Route path="party-admins/:userId" element={<RoleDashboard role="SUPER_ADMIN" portal="parties" />} />
            <Route path="elections" element={<OpsPage view="Elections" />} />
            <Route path="elections/:electionId" element={<OpsPage view="Elections" />} />
            <Route path="election-types" element={<OpsPage view="Election Types" />} />
            <Route path="constituencies" element={<OpsPage view="Constituencies" />} />
            <Route path="constituencies/new" element={<OpsPage view="Constituencies" mode="create" />} />
            <Route path="constituencies/:constituencyId" element={<OpsPage view="Constituencies" />} />
            <Route path="stations" element={<OpsPage view="Polling Stations" />} />
            <Route path="stations/new" element={<OpsPage view="Polling Stations" stationMode="station" />} />
            <Route path="candidates" element={<Navigate to="/403" replace />} />
            <Route path="candidates/:candidateId" element={<Navigate to="/403" replace />} />
            <Route path="results" element={<Navigate to="/403" replace />} />
            <Route path="results/:electionId" element={<Navigate to="/403" replace />} />
            <Route path="reports" element={<Navigate to="/403" replace />} />
            <Route path="activity-log" element={<OpsPage view="Activity Log" />} />
            <Route path="settings" element={<Navigate to="/super-admin/dashboard" replace />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="requests" element={<Navigate to="/super-admin/parties" replace />} />
          </Route>

          <Route path="party-admin" element={<RequireRole roles={["PARTY_ADMIN"]} />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<RoleDashboard role="PARTY_ADMIN" portal="dashboard" />} />
            <Route path="dashboard/reporting" element={<PartyReportingPage />} />
            <Route path="dashboard/contests/:contestId/stations/:stationId" element={<HalqaDetailPage portal="party" />} />
            <Route path="dashboard/contests/:contestId" element={<HalqaDetailPage portal="party" />} />
            <Route path="candidates" element={<OpsPage view="Candidates" />} />
            <Route path="contestants" element={<ContestantWorkspace mode="list" />} />
            <Route path="contestants/new" element={<ContestantWorkspace mode="create" />} />
            <Route path="contestants/import" element={<ContestantWorkspace mode="import" />} />
            <Route path="contestants/:contestantId" element={<ContestantWorkspace mode="edit" />} />
            <Route path="candidates/create" element={<RoleDashboard role="PARTY_ADMIN" portal="create-candidate" />} />
            <Route path="candidates/:candidateId" element={<OpsPage view="Candidates" />} />
            <Route path="candidate-requests" element={<RoleDashboard role="PARTY_ADMIN" portal="candidate-requests" />} />
            <Route path="agent-requests" element={<Navigate to="/party-admin/agents" replace />} />
            <Route path="agents" element={<RoleDashboard role="PARTY_ADMIN" portal="agents" />} />
            <Route path="elections" element={<OpsPage view="Elections" />} />
            <Route path="elections/:electionId" element={<OpsPage view="Elections" />} />
            <Route path="constituencies" element={<OpsPage view="Constituencies" />} />
            <Route path="stations" element={<OpsPage view="Polling Stations" />} />
            <Route path="teams" element={<OpsPage view="Teams & Appointments" />} />
            <Route path="verification" element={<OpsPage view="Verification" />} />
            <Route path="results" element={<OpsPage view="Results" />} />
            <Route path="results/:electionId" element={<Navigate to="/party-admin/results" replace />} />
            <Route path="reports" element={<OpsPage view="Reports" />} />
            <Route path="activity-log" element={<Navigate to="/party-admin/dashboard" replace />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="requests" element={<Navigate to="/party-admin/candidates" replace />} />
          </Route>

          <Route path="candidate" element={<RequireRole roles={["CANDIDATE"]} />}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<RoleDashboard role="CANDIDATE" portal="dashboard" />} />
            <Route path="dashboard/contests/:contestId/stations/:stationId" element={<HalqaDetailPage portal="candidate" />} />
            <Route path="dashboard/contests/:contestId" element={<HalqaDetailPage portal="candidate" />} />
            <Route path="stations" element={<OpsPage view="Polling Stations" />} />
            <Route path="stations/create" element={<Navigate to="/candidate/stations" replace />} />
            <Route path="stations/import" element={<Navigate to="/candidate/stations" replace />} />
            <Route path="stations/:stationId" element={<OpsPage view="Polling Stations" />} />
            <Route path="agents" element={<RoleDashboard role="CANDIDATE" portal="agents" />} />
            <Route path="agents/create" element={<RoleDashboard role="CANDIDATE" portal="create-agent" />} />
            <Route path="agents/invite" element={<Navigate to="/candidate/agents/create" replace />} />
            <Route path="agents/:agentId" element={<RoleDashboard role="CANDIDATE" portal="agents" />} />
            <Route path="agent-requests" element={<Navigate to="/candidate/agents" replace />} />
            <Route path="teams" element={<Navigate to="/candidate/stations" replace />} />
            <Route path="assignments" element={<Navigate to="/candidate/agents" replace />} />
            <Route path="results" element={<OpsPage view="Results" />} />
            <Route path="results/:stationId" element={<OpsPage view="Results" />} />
            <Route path="reports" element={<Navigate to="/candidate/results" replace />} />
            <Route path="activity-log" element={<Navigate to="/candidate/dashboard" replace />} />
            <Route path="settings" element={<Navigate to="/candidate/profile" replace />} />
            <Route path="profile" element={<ProfilePage />} />
          </Route>

          <Route path="agent" element={<RequireRole roles={["POLLING_AGENT"]} />}>
            <Route index element={<Navigate to="submit-votes" replace />} />
            <Route path="submit-votes" element={<AgentSubmitVotesPage />} />
            <Route path="dashboard" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="stations" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="stations/:stationId" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="submissions" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="submissions/new" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="submissions/:submissionId" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="form45/upload" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="history" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="activity-log" element={<Navigate to="/agent/submit-votes" replace />} />
            <Route path="profile" element={<ProfilePage />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} errorElement={<RouteError />} />
    </Routes>
  );
}

function HomeOrLegacy() {
  const [params] = useSearchParams();
  if (params.get("activate")) return <LegacyActivateRedirect />;
  return <HomeRedirect />;
}

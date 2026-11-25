import { useEffect, useMemo, useState } from "react";
import { api, authStorage, AuthUser } from "./api";

interface AuthModalProps {
  onSuccess: (user: AuthUser) => void;
  notify: (msg: string) => void;
}

type Mode = "signin" | "request";
type RoleChoice = "party" | "candidate" | "agent" | null;

export function AuthModal({ onSuccess, notify }: AuthModalProps) {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [mode, setMode] = useState<Mode>(params.get("activate") ? "signin" : "signin");
  const [role, setRole] = useState<RoleChoice>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [partyCode, setPartyCode] = useState("");
  const [partyName, setPartyName] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [electionId, setElectionId] = useState("");
  const [constituencyCode, setConstituencyCode] = useState("");
  const [contestId, setContestId] = useState("");
  const [requestPassword, setRequestPassword] = useState("");
  const [parties, setParties] = useState<{ id: string; name: string; code: string }[]>([]);
  const [elections, setElections] = useState<{ id: string; title: string; isSynthetic: boolean }[]>([]);
  const [contests, setContests] = useState<{ id: string; contestTitle: string; constituency: { code: string; name: string; electionId: string } }[]>([]);
  const [activateToken, setActivateToken] = useState(params.get("activate") || "");
  const [activatePassword, setActivatePassword] = useState("");
  const showActivate = Boolean(params.get("activate"));

  useEffect(() => {
    if (mode !== "request" && !role) return;
    api.get("/auth/registration-parties").then(setParties).catch((e) => setError(e.message));
    api.get("/auth/registration-elections").then((rows) => {
      setElections(rows);
      setElectionId((previous) => previous || rows[0]?.id || "");
    }).catch((e) => setError(e.message));
    api.get("/auth/registration-contests").then(setContests).catch((e) => setError(e.message));
  }, [mode, role]);

  const filteredContests = contests.filter((c) => !electionId || c.constituency.electionId === electionId);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/login", { emailOrPhone: loginEmail, password: loginPassword });
      authStorage.setToken(res.accessToken);
      authStorage.setRefresh(res.refreshToken);
      authStorage.setUser(res.user);
      notify(`Signed in as ${res.user.fullName} (${res.user.role})`);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err.message || "Failed to log in");
    } finally {
      setLoading(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/activate", { token: activateToken, password: activatePassword });
      setSuccess(res.message);
      notify(res.message);
      setLoginEmail(res.email || "");
      setMode("signin");
      window.history.replaceState({}, "", "/");
    } catch (err: any) {
      setError(err.message || "Activation failed");
    } finally {
      setLoading(false);
    }
  };

  const submitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      if (role === "party") {
        const res = await api.post("/auth/register-party-admin", { fullName, email, phone: phone || undefined, password: requestPassword, partyCode, partyName });
        setSuccess(res.message);
      } else if (role === "candidate") {
        const res = await api.post("/auth/register-candidate", {
          fullName,
          email,
          phone,
          organizationId,
          password: requestPassword,
          requestedElectionId: electionId,
          requestedConstituencyCode: constituencyCode,
        });
        setSuccess(res.message);
      } else if (role === "agent") {
        const res = await api.post("/auth/register-agent", { fullName, email, phone: phone || undefined, password: requestPassword, organizationId, contestId });
        setSuccess(res.message);
      }
    } catch (err: any) {
      setError(err.message || "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-screen">
      <div className="auth-card auth-card-wide">
        <div className="auth-brand">
          <span>EC</span>
          <div>
            <strong>Election Command</strong>
            <small>Authorized registration and sign in</small>
          </div>
        </div>
        <div className="auth-state-tabs auth-two-tabs">
          <button className={mode === "signin" ? "active" : ""} onClick={() => { setMode("signin"); setError(null); setSuccess(null); }}>Sign In</button>
          <button className={mode === "request" ? "active" : ""} onClick={() => { setMode("request"); setRole(null); setError(null); setSuccess(null); }}>Request Access</button>
        </div>
        {error && <div role="alert" className="auth-alert">{error}</div>}
        {success && <div role="status" className="auth-success">{success}</div>}

        {mode === "signin" && showActivate && !success && (
          <form onSubmit={handleActivate} className="auth-form">
            <div className="auth-copy">
              <h2>Activate your account</h2>
              <p>Use the single-use activation link from your approver, then create a password.</p>
            </div>
            <label><span>Activation token</span><input required value={activateToken} onChange={(e) => setActivateToken(e.target.value)} /></label>
            <label><span>Create password</span><input type="password" required minLength={8} value={activatePassword} onChange={(e) => setActivatePassword(e.target.value)} /></label>
            <button className="auth-primary" disabled={loading}>{loading ? "Activating…" : "Activate account"}</button>
          </form>
        )}

        {mode === "signin" && !showActivate && (
          <form onSubmit={handleLogin} className="auth-form">
            <div className="auth-copy">
              <h2>Secure sign in</h2>
              <p>After your request is approved, sign in with the email and password you registered.</p>
            </div>
            <label><span>Email or phone</span><input required autoComplete="username" value={loginEmail} onChange={(e) => setLoginEmail(e.target.value)} /></label>
            <label><span>Password</span><input type="password" required autoComplete="current-password" value={loginPassword} onChange={(e) => setLoginPassword(e.target.value)} /></label>
            <button className="auth-primary" disabled={loading}>{loading ? "Authenticating…" : "Sign in securely"}</button>
          </form>
        )}

        {mode === "request" && !role && !success && (
          <div>
            <div className="auth-copy">
              <h2>Request access</h2>
              <p>Choose the role you are applying for. A higher-level authorized user must approve your request.</p>
            </div>
            <div className="role-cards">
              <button type="button" className="role-card" onClick={() => setRole("party")}>
                <strong>Party Admin</strong>
                <span>Register a political party organization. Super Admin reviews this request.</span>
              </button>
              <button type="button" className="role-card" onClick={() => setRole("candidate")}>
                <strong>Candidate</strong>
                <span>Apply under an active party, election, and constituency. Party Admin reviews this request.</span>
              </button>
              <button type="button" className="role-card" onClick={() => setRole("agent")}>
                <strong>Polling Agent</strong>
                <span>Apply under a party and constituency. Candidate or Party Admin can approve. Station assignment happens later.</span>
              </button>
            </div>
          </div>
        )}

        {mode === "request" && role && !success && (
          <form onSubmit={submitRequest} className="auth-form">
            <button type="button" className="button secondary" onClick={() => setRole(null)}>Back to role choice</button>
            <div className="auth-copy">
              <h2>{role === "party" ? "Party Admin registration" : role === "candidate" ? "Candidate registration" : "Polling Agent registration"}</h2>
              <p>Choose a password now. After an authorized approver accepts your request, sign in here with this email and password. No activation token is required.</p>
            </div>
            <label><span>Full name</span><input required value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
            <label><span>Email</span><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label><span>Phone {role === "party" || role === "agent" ? "(optional)" : ""}</span><input required={role === "candidate"} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
            <label><span>Password</span><input type="password" required minLength={8} autoComplete="new-password" value={requestPassword} onChange={(e) => setRequestPassword(e.target.value)} /></label>
            {role === "party" && (
              <>
                <label><span>Party code</span><input required value={partyCode} onChange={(e) => setPartyCode(e.target.value)} /></label>
                <label><span>Party name</span><input required value={partyName} onChange={(e) => setPartyName(e.target.value)} /></label>
              </>
            )}
            {(role === "candidate" || role === "agent") && (
              <label><span>Political party</span>
                <select required value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>
                  <option value="">Select active party</option>
                  {parties.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
                </select>
              </label>
            )}
            {role === "candidate" && (
              <>
                <label><span>Election</span>
                  <select required value={electionId} onChange={(e) => setElectionId(e.target.value)}>
                    <option value="">Select election</option>
                    {elections.map((el) => <option key={el.id} value={el.id}>{el.title}</option>)}
                  </select>
                </label>
                <label><span>Constituency</span>
                  <select required value={constituencyCode} onChange={(e) => setConstituencyCode(e.target.value)}>
                    <option value="">Select constituency</option>
                    {filteredContests.map((c) => <option key={c.id} value={c.constituency.code}>{c.constituency.code} · {c.contestTitle}</option>)}
                  </select>
                </label>
              </>
            )}
            {role === "agent" && (
              <label><span>Constituency contest</span>
                <select required value={contestId} onChange={(e) => setContestId(e.target.value)}>
                  <option value="">Select contest</option>
                  {contests.map((c) => <option key={c.id} value={c.id}>{c.constituency.code} · {c.contestTitle}</option>)}
                </select>
              </label>
            )}
            <button className="auth-primary" disabled={loading}>{loading ? "Submitting…" : "Submit registration request"}</button>
          </form>
        )}
        <small className="auth-security">One role per account. Approval is enforced on the server, not by the form you choose.</small>
      </div>
    </div>
  );
}

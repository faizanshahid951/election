import { useState } from "react";
import { api, authStorage, AuthUser } from "./api";

interface AuthModalProps {
  onSuccess: (user: AuthUser) => void;
  notify: (msg: string) => void;
}

export function AuthModal({ onSuccess, notify }: AuthModalProps) {
  const [tab, setTab] = useState<"login" | "candidate" | "agent">("login");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Login form state
  const [loginEmail, setLoginEmail] = useState("superadmin@electioncommand.internal");
  const [loginPassword, setLoginPassword] = useState("ChangeMeInProd123!Secure");

  // Candidate Registration form state
  const [candName, setCandName] = useState("");
  const [candEmail, setCandEmail] = useState("");
  const [candPhone, setCandPhone] = useState("");
  const [candPassword, setCandPassword] = useState("");
  const [candPartyId, setCandPartyId] = useState("");
  const [candConstituency, setCandConstituency] = useState("NA-118");

  // Agent Activation form state
  const [agentToken, setAgentToken] = useState("");
  const [agentPassword, setAgentPassword] = useState("");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/login", {
        emailOrPhone: loginEmail,
        password: loginPassword,
      });
      authStorage.setToken(res.accessToken);
      authStorage.setRefreshToken(res.refreshToken);
      authStorage.setUser(res.user);
      notify(`Signed in as ${res.user.fullName} (${res.user.role})`);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err.message || "Failed to log in");
    } finally {
      setLoading(false);
    }
  };

  const handleCandidateRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/register-candidate", {
        fullName: candName,
        email: candEmail,
        phone: candPhone,
        password: candPassword,
        organizationId: candPartyId,
        requestedElectionId: "demo-election",
        requestedConstituencyCode: candConstituency,
      });
      notify(res.message);
      setTab("login");
    } catch (err: any) {
      setError(err.message || "Failed to register candidate");
    } finally {
      setLoading(false);
    }
  };

  const handleAgentActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/activate-agent", {
        token: agentToken,
        password: agentPassword,
      });
      notify(res.message);
      setLoginEmail(res.email);
      setLoginPassword(agentPassword);
      setTab("login");
    } catch (err: any) {
      setError(err.message || "Failed to activate agent invitation");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-preview-stage" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#0B0F17", padding: "2rem" }}>
      <div className="auth-card" style={{ maxWidth: "460px", width: "100%" }}>
        <div className="auth-brand">
          <span>EC</span>
          <div>
            <strong>Election Command</strong>
            <small>Internal Provisional Monitoring Platform</small>
          </div>
        </div>

        <div className="auth-state-tabs" style={{ marginBottom: "1.5rem" }}>
          <button className={tab === "login" ? "active" : ""} onClick={() => { setTab("login"); setError(null); }}>
            Sign In
          </button>
          <button className={tab === "candidate" ? "active" : ""} onClick={() => { setTab("candidate"); setError(null); }}>
            Candidate Register
          </button>
          <button className={tab === "agent" ? "active" : ""} onClick={() => { setTab("agent"); setError(null); }}>
            Activate Agent
          </button>
        </div>

        {error && (
          <div style={{ padding: "0.75rem 1rem", background: "rgba(239, 68, 68, 0.15)", border: "1px solid rgba(239, 68, 68, 0.4)", borderRadius: "8px", color: "#FCA5A5", fontSize: "0.85rem", marginBottom: "1rem" }}>
            {error}
          </div>
        )}

        {tab === "login" && (
          <form onSubmit={handleLogin}>
            <div className="auth-copy">
              <h2>Role-Based Sign In</h2>
              <p>Enter your authorized credentials. Your operational role determines dashboard access.</p>
            </div>
            <label>
              <span>Email or phone</span>
              <input
                type="text"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="superadmin@electioncommand.internal"
              />
            </label>
            <label style={{ marginTop: "1rem" }}>
              <span>Password</span>
              <div className="password-field">
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                />
              </div>
            </label>
            <button className="auth-primary" style={{ marginTop: "1.5rem" }} disabled={loading}>
              {loading ? "Authenticating..." : "Sign in securely"}
            </button>
          </form>
        )}

        {tab === "candidate" && (
          <form onSubmit={handleCandidateRegister}>
            <div className="auth-copy">
              <h2>Candidate Registration</h2>
              <p>Apply for contest endorsement. Status will be PENDING_APPROVAL until verified by Party Admin.</p>
            </div>
            <label>
              <span>Full Name</span>
              <input type="text" required value={candName} onChange={(e) => setCandName(e.target.value)} placeholder="Dr. Yasmin Rashid" />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Email</span>
              <input type="email" required value={candEmail} onChange={(e) => setCandEmail(e.target.value)} placeholder="candidate@example.pk" />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Phone</span>
              <input type="text" required value={candPhone} onChange={(e) => setCandPhone(e.target.value)} placeholder="03001234567" />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Password (min 8 chars)</span>
              <input type="password" required minLength={8} value={candPassword} onChange={(e) => setCandPassword(e.target.value)} />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Political Party ID (UUID)</span>
              <input type="text" required value={candPartyId} onChange={(e) => setCandPartyId(e.target.value)} placeholder="Copy from Party Admin dashboard" />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Requested Constituency</span>
              <input type="text" required value={candConstituency} onChange={(e) => setCandConstituency(e.target.value)} placeholder="NA-118" />
            </label>
            <button className="auth-primary" style={{ marginTop: "1.5rem" }} disabled={loading}>
              {loading ? "Submitting..." : "Submit Registration"}
            </button>
          </form>
        )}

        {tab === "agent" && (
          <form onSubmit={handleAgentActivate}>
            <div className="auth-copy">
              <h2>Activate Agent Invitation</h2>
              <p>Enter the secure single-use token provided by your authorized Candidate or Party Admin.</p>
            </div>
            <label>
              <span>Invitation Token</span>
              <input type="text" required value={agentToken} onChange={(e) => setAgentToken(e.target.value)} placeholder="32-byte hex token" />
            </label>
            <label style={{ marginTop: "0.75rem" }}>
              <span>Create Password (min 8 chars)</span>
              <input type="password" required minLength={8} value={agentPassword} onChange={(e) => setAgentPassword(e.target.value)} />
            </label>
            <button className="auth-primary" style={{ marginTop: "1.5rem" }} disabled={loading}>
              {loading ? "Activating..." : "Activate Account & Sign In"}
            </button>
          </form>
        )}

        <small className="auth-security" style={{ marginTop: "1.5rem", display: "flex", alignItems: "center", justifyContent: "center" }}>
          Protected by multi-tenant organization authorization policies
        </small>
      </div>
    </div>
  );
}

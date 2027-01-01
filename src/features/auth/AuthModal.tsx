import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, authStorage, AuthUser } from "../../shared/api/api";
import { AuthLayout, AuthPasswordToggle } from "./AuthLayout";
import { PASSWORD_MIN_LENGTH, passwordPolicyError } from "./passwordPolicy";

interface AuthModalProps {
  onSuccess: (user: AuthUser) => void;
  notify: (msg: string) => void;
  screen: "signin" | "activate";
}

export function AuthModal({ onSuccess, notify, screen }: AuthModalProps) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const showActivate = screen === "activate";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [activateToken, setActivateToken] = useState(params.get("token") || params.get("activate") || "");
  const [activatePassword, setActivatePassword] = useState("");
  const [activateConfirm, setActivateConfirm] = useState("");
  const [showActivatePassword, setShowActivatePassword] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/login", { emailOrPhone: loginEmail, password: loginPassword });
      if (res.mustChangePassword && res.setupToken) {
        authStorage.setToken(res.setupToken, null);
        authStorage.setUser({ ...res.user, mustChangePassword: true });
        notify("Choose a new password to finish signing in.");
        onSuccess({ ...res.user, mustChangePassword: true });
        return;
      }
      authStorage.setToken(res.accessToken, res.session);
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
    if (activatePassword !== activateConfirm) {
      setError("Passwords do not match.");
      return;
    }
    const policyError = passwordPolicyError(activatePassword);
    if (policyError) {
      setError(policyError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/activate", { token: activateToken, password: activatePassword });
      setSuccess(res.message);
      notify(res.message);
      setLoginEmail(res.email || "");
      navigate("/login", { replace: true });
    } catch (err: any) {
      setError(err.message || "Activation failed");
    } finally {
      setLoading(false);
    }
  };

  if (showActivate) {
    return (
      <AuthLayout
        title="Activate your account"
        subtitle="Use the single-use activation link from your approver, then create a password of at least 12 characters with a letter and a number."
      >
        {error ? (
          <div role="alert" className="ec-auth-alert">
            {error}
          </div>
        ) : null}
        {success ? (
          <div role="status" className="ec-auth-success">
            {success}
          </div>
        ) : (
          <form onSubmit={handleActivate} className="ec-auth-form">
            <label className="ec-auth-field">
              <span>Activation token</span>
              <input required value={activateToken} onChange={(e) => setActivateToken(e.target.value)} />
            </label>
            <label className="ec-auth-field">
              <span>Create password</span>
              <div className="ec-auth-password">
                <input
                  type={showActivatePassword ? "text" : "password"}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  autoComplete="new-password"
                  value={activatePassword}
                  onChange={(e) => setActivatePassword(e.target.value)}
                />
                <AuthPasswordToggle visible={showActivatePassword} onToggle={() => setShowActivatePassword((v) => !v)} />
              </div>
            </label>
            <label className="ec-auth-field">
              <span>Confirm password</span>
              <div className="ec-auth-password">
                <input
                  type={showActivatePassword ? "text" : "password"}
                  required
                  minLength={PASSWORD_MIN_LENGTH}
                  autoComplete="new-password"
                  value={activateConfirm}
                  onChange={(e) => setActivateConfirm(e.target.value)}
                />
                <AuthPasswordToggle visible={showActivatePassword} onToggle={() => setShowActivatePassword((v) => !v)} />
              </div>
            </label>
            <button className="ec-auth-submit" disabled={loading}>
              {loading ? "Activating…" : "Activate account"}
            </button>
            <Link className="ec-auth-text-link" to="/login">
              Back to sign in
            </Link>
          </form>
        )}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to access your Election Command workspace."
      notice={
        <>
          <LockNoticeIcon />
          <p>Accounts are created by authorized administrators. Public registration is not available.</p>
        </>
      }
    >
      {error ? (
        <div role="alert" className="ec-auth-alert">
          {error}
        </div>
      ) : null}
      <form onSubmit={handleLogin} className="ec-auth-form">
        <label className="ec-auth-field">
          <span>Email, username, or phone</span>
          <input
            required
            autoComplete="username"
            name="username"
            placeholder="Enter your email, username, or phone"
            value={loginEmail}
            onChange={(e) => setLoginEmail(e.target.value)}
          />
        </label>
        <label className="ec-auth-field">
          <span>Password</span>
          <div className="ec-auth-password">
            <input
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              name="password"
              placeholder="Enter your password"
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
            />
            <AuthPasswordToggle visible={showPassword} onToggle={() => setShowPassword((v) => !v)} />
          </div>
        </label>
        <div className="ec-auth-forgot-row">
          <Link className="ec-auth-forgot" to="/forgot-password">
            Forgot password?
          </Link>
        </div>
        <button className="ec-auth-submit" type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </AuthLayout>
  );
}

function LockNoticeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

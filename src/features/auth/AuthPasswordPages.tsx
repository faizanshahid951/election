import { FormEvent, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { api, authStorage } from "../../shared/api/api";
import { useAuth } from "../../app/providers/AuthContext";
import { AuthLayout, AuthPasswordToggle } from "./AuthLayout";
import { ROLE_HOME, type Role } from "../../app/routing/routing";
import { PASSWORD_MIN_LENGTH, passwordPolicyError } from "./passwordPolicy";

const GENERIC_SENT =
  "If an account exists for this email, password reset instructions will be sent.";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post("/auth/forgot-password", { email: email.trim() });
      setSent(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Request failed. Try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title={sent ? "Check your email" : "Forgot password"}
      subtitle={
        sent
          ? GENERIC_SENT
          : "Enter the email address registered with your Election Command account."
      }
    >
      {error ? (
        <div role="alert" className="ec-auth-alert">
          {error}
        </div>
      ) : null}
      {sent ? (
        <Link className="ec-auth-submit" to="/login">
          Back to sign in
        </Link>
      ) : (
        <form onSubmit={submit} className="ec-auth-form">
          <label className="ec-auth-field">
            <span>Email address</span>
            <input
              type="email"
              required
              autoComplete="email"
              placeholder="Enter your email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <button className="ec-auth-submit" type="submit" disabled={loading} aria-busy={loading}>
            {loading ? "Sending…" : "Send reset link"}
          </button>
          <Link className="ec-auth-text-link" to="/login">
            Back to sign in
          </Link>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [checking, setChecking] = useState(true);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const raw = params.get("token") || "";
    if (!raw) {
      setChecking(false);
      setTokenError("Reset link is missing or invalid.");
      return;
    }
    setToken(raw);
    window.history.replaceState({}, "", "/reset-password");
    api
      .post("/auth/validate-reset-token", { token: raw })
      .then(() => setTokenError(null))
      .catch((err: Error) => setTokenError(err.message || "This reset link is invalid or has expired."))
      .finally(() => setChecking(false));
  }, [params]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    const policyError = passwordPolicyError(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.post("/auth/reset-password", { token, password, confirmPassword: confirm });
      navigate("/password-reset/success", { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setLoading(false);
    }
  };

  if (checking) {
    return (
      <AuthLayout title="Password recovery" subtitle="Verifying reset link…">
        <div className="ec-auth-loading" role="status">
          Verifying reset link…
        </div>
      </AuthLayout>
    );
  }

  if (tokenError) {
    return (
      <AuthLayout title="Password recovery" subtitle="Request a new reset link from the forgot password screen.">
        <div className="ec-auth-alert" role="alert">
          {tokenError}
        </div>
        <Link className="ec-auth-submit" to="/forgot-password">
          Request new link
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" subtitle="Use at least 12 characters, including a letter and a number. After reset, sign in with this password for your existing role.">
      <form onSubmit={submit} className="ec-auth-form">
        {error ? (
          <div role="alert" className="ec-auth-alert">
            {error}
          </div>
        ) : null}
        <label className="ec-auth-field">
          <span>New password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <label className="ec-auth-field">
          <span>Confirm password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <button className="ec-auth-submit" type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Updating…" : "Reset password"}
        </button>
        <Link className="ec-auth-text-link" to="/login">
          Back to sign in
        </Link>
      </form>
    </AuthLayout>
  );
}

export function ChangePasswordPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!authStorage.getToken()) {
    return <Navigate to="/login" replace />;
  }
  if (user && !user.mustChangePassword) {
    return <Navigate to={ROLE_HOME[user.role]} replace />;
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    const policyError = passwordPolicyError(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/auth/change-password", { password, confirmPassword: confirm });
      authStorage.setToken(res.accessToken, res.session);
      authStorage.setUser({ ...res.user, mustChangePassword: false });
      setUser({ ...res.user, mustChangePassword: false });
      navigate(ROLE_HOME[res.user.role as Role], { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not update password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Choose a new password"
      subtitle="Your temporary password can be used only once. Set a new password of at least 12 characters with letters and numbers. You cannot reuse the temporary password."
    >
      {error ? (
        <div role="alert" className="ec-auth-alert">
          {error}
        </div>
      ) : null}
      <form className="ec-auth-form" onSubmit={submit}>
        <label className="ec-auth-field">
          <span>New password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={12}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <label className="ec-auth-field">
          <span>Confirm password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={12}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <button className="ec-auth-submit" type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Saving…" : "Save password and continue"}
        </button>
      </form>
    </AuthLayout>
  );
}

export function AccountSetupPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState("");
  const [checking, setChecking] = useState(true);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const raw = params.get("token") || "";
    if (!raw) {
      setChecking(false);
      setTokenError("Setup link is missing or invalid.");
      return;
    }
    setToken(raw);
    window.history.replaceState({}, "", "/account-setup");
    api
      .post("/auth/validate-setup-token", { token: raw })
      .then(() => setTokenError(null))
      .catch((err: Error) => setTokenError(err.message || "This setup link is invalid or has expired."))
      .finally(() => setChecking(false));
  }, [params]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    const policyError = passwordPolicyError(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await api.post("/auth/account-setup", { token, password, confirmPassword: confirm });
      navigate("/login", { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not set the password.");
    } finally {
      setLoading(false);
    }
  };

  if (checking) {
    return (
      <AuthLayout title="Set your password" subtitle="Verifying setup link…">
        <div className="ec-auth-loading" role="status">Verifying setup link…</div>
      </AuthLayout>
    );
  }
  if (tokenError) {
    return (
      <AuthLayout title="Set your password" subtitle="Ask the person who invited you to send a new setup link.">
        <div className="ec-auth-alert" role="alert">{tokenError}</div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title="Set your password" subtitle="Use at least 12 characters, including a letter and a number. This link works once.">
      <form onSubmit={submit} className="ec-auth-form">
        {error ? <div role="alert" className="ec-auth-alert">{error}</div> : null}
        <label className="ec-auth-field">
          <span>Password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <label className="ec-auth-field">
          <span>Confirm password</span>
          <div className="ec-auth-password">
            <input
              type={show ? "text" : "password"}
              required
              minLength={PASSWORD_MIN_LENGTH}
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
            <AuthPasswordToggle visible={show} onToggle={() => setShow((v) => !v)} />
          </div>
        </label>
        <button className="ec-auth-submit" type="submit" disabled={loading}>{loading ? "Saving…" : "Set password"}</button>
      </form>
    </AuthLayout>
  );
}

export function PasswordResetSuccessPage() {
  return (
    <AuthLayout title="Password updated" subtitle="Your password has been reset successfully. You can now sign in using your new password.">
      <Link className="ec-auth-submit" to="/login">
        Back to sign in
      </Link>
    </AuthLayout>
  );
}

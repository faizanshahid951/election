import type { ReactNode } from "react";
import { BrandLogo } from "../../shared/components/BrandLogo";

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`ec-auth-brand${compact ? " is-compact" : ""}`}>
      <BrandLogo variant="auth" />
      <div>
        <strong>Election Command</strong>
        <small>AUTHORIZED ACCESS</small>
      </div>
    </div>
  );
}

function BrandPanel() {
  return (
    <aside className="ec-auth-brand-panel" aria-hidden="true">
      <div className="ec-auth-pattern">
        <svg className="ec-auth-pattern-svg" viewBox="0 0 800 1200" preserveAspectRatio="xMidYMid slice">
          <defs>
            <pattern id="ec-auth-grid" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M48 0H0V48" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="800" height="1200" fill="url(#ec-auth-grid)" />
          <circle cx="280" cy="560" r="420" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
          <circle cx="280" cy="560" r="280" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
          <circle cx="280" cy="560" r="150" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
          <circle cx="160" cy="220" r="3" fill="rgba(255,255,255,0.18)" />
          <circle cx="520" cy="340" r="2.5" fill="rgba(255,255,255,0.16)" />
          <circle cx="640" cy="780" r="2.5" fill="rgba(255,255,255,0.14)" />
          <circle cx="120" cy="900" r="2" fill="rgba(255,255,255,0.12)" />
        </svg>
      </div>
      <div className="ec-auth-brand-panel-inner">
        <BrandMark />
        <div className="ec-auth-hero">
          <h2>
            Clarity. Coordination.
            <br />
            Confidence.
          </h2>
          <p>A centralized workspace for authorized teams.</p>
        </div>
        <p className="ec-auth-personnel">
          <LockIcon />
          Authorized personnel only
        </p>
      </div>
    </aside>
  );
}

function LockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

export function AuthLayout({
  title,
  subtitle,
  children,
  notice,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  notice?: ReactNode;
}) {
  return (
    <div className="ec-auth" lang="en" dir="ltr">
      <BrandPanel />
      <main className="ec-auth-panel">
        <div className="ec-auth-form-wrap">
          <div className="ec-auth-mobile-brand">
            <BrandMark compact />
          </div>
          <header className="ec-auth-heading">
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </header>
          {children}
          {notice ? <div className="ec-auth-notice">{notice}</div> : null}
        </div>
      </main>
    </div>
  );
}

export function AuthPasswordToggle({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="ec-auth-eye"
      onClick={onToggle}
      aria-pressed={visible}
      aria-label={visible ? "Hide password" : "Show password"}
    >
      {visible ? <EyeOffIcon /> : <EyeIcon />}
    </button>
  );
}

function EyeIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M3 3l18 18M10.6 10.6A3 3 0 0 0 12 15a3 3 0 0 0 2.4-4.4M9.9 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-4.2 4.8M6.1 6.1C3.8 7.8 2 12 2 12s3.5 7 10 7c1.4 0 2.7-.3 3.9-.8" />
    </svg>
  );
}

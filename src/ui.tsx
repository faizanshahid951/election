import { type CSSProperties, type ReactNode } from "react";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}

export function StatusBadge({ tone, children }: { tone: "green" | "amber" | "red" | "neutral"; children: ReactNode }) {
  return <span className={`badge badge-${tone === "neutral" ? "muted" : tone}`}>{children}</span>;
}

export function ConfirmBar({
  message,
  onConfirm,
  onCancel,
}: {
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="confirm-bar" role="alertdialog">
      <p>{message}</p>
      <button className="button secondary" type="button" onClick={onCancel}>Cancel</button>
      <button className="button primary" type="button" onClick={onConfirm}>Confirm</button>
    </div>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <section className="ops-panel" style={style}>
      {children}
    </section>
  );
}

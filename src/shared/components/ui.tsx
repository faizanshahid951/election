import { type ReactNode } from "react";
import { useLanguage } from "../../app/providers/LanguageContext";
import { fill, sharedText } from "../language/sharedLabels";

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{body}</p>
    </div>
  );
}

export function SetupBadge({ tone, children }: { tone: "green" | "amber" | "red" | "gray"; children: ReactNode }) {
  return <span className={`setup-badge ${tone}`}>{children}</span>;
}

export function SetupPager({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { language } = useLanguage();
  const text = sharedText(language);
  return (
    <div className="setup-pager">
      <button type="button" className="button secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {text.previous}
      </button>
      <span dir="ltr">
        {fill(text.pageOf, { page, pages, total })}
      </span>
      <button type="button" className="button secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {text.next}
      </button>
    </div>
  );
}

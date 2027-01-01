import { Link } from "react-router-dom";
import { useShell } from "../../app/layout/shellContext";

type OverviewCount = { label: string; value: string; key?: string };

type OverviewLive = {
  kpis?: OverviewCount[];
  unfinished?: OverviewCount[];
};

const COPY = {
  EN: {
    title: "Overview",
    subtitle: "Election administration and system setup summary.",
    summary: "Setup summary",
    loading: "Loading setup status…",
    unfinished: "Unfinished setup",
    parties: "Political Parties",
    elections: "Elections",
    constituencies: "Constituencies",
    stations: "Polling Stations",
    draft: "Draft elections",
    draftHint: "Status is Draft",
    invited: "Parties with invited admins",
    invitedHint: "A party admin account is still Invited",
    missingStations: "Constituencies without stations",
    missingStationsHint: "No polling station is linked",
    loadFailed: "Setup status could not be loaded.",
  },
  UR: {
    title: "جائزہ",
    subtitle: "انتخابات کے انتظام اور سسٹم سیٹ اپ کا خلاصہ۔",
    summary: "سیٹ اپ کا خلاصہ",
    loading: "سیٹ اپ کی حالت لوڈ ہو رہی ہے…",
    unfinished: "نامکمل سیٹ اپ",
    parties: "سیاسی جماعتیں",
    elections: "انتخابات",
    constituencies: "حلقے",
    stations: "پولنگ اسٹیشن",
    draft: "ڈرافٹ انتخابات",
    draftHint: "حیثیت ڈرافٹ ہے",
    invited: "مدعو ایڈمن والی پارٹیاں",
    invitedHint: "پارٹی ایڈمن اکاؤنٹ ابھی مدعو ہے",
    missingStations: "بغیر اسٹیشن والے حلقے",
    missingStationsHint: "کوئی پولنگ اسٹیشن منسلک نہیں",
    loadFailed: "سیٹ اپ کی حالت لوڈ نہیں ہو سکی۔",
  },
} as const;

const CARDS = [
  { source: "Organizations", label: "parties", to: "/super-admin/parties" },
  { source: "Elections", label: "elections", to: "/super-admin/elections" },
  { source: "Constituencies", label: "constituencies", to: "/super-admin/constituencies" },
  { source: "Polling stations", label: "stations", to: "/super-admin/stations" },
] as const;

const UNFINISHED = [
  {
    key: "draftElections",
    label: "draft",
    hint: "draftHint",
    to: "/super-admin/elections",
  },
  {
    key: "partiesWithInvitedAdmins",
    label: "invited",
    hint: "invitedHint",
    to: "/super-admin/parties",
  },
  {
    key: "constituenciesWithoutStationLinks",
    label: "missingStations",
    hint: "missingStationsHint",
    to: "/super-admin/constituencies",
  },
] as const;

export function OverviewDashboard({
  live,
  liveError,
}: {
  live: OverviewLive | null;
  liveError: string;
}) {
  const { language } = useShell();
  const text = COPY[language];
  const counts = new Map((live?.kpis || []).map((kpi) => [kpi.label, kpi.value]));
  const unfinished = new Map((live?.unfinished || []).map((row) => [row.key || row.label, row.value]));

  return (
    <div className="super-overview" dir={language === "UR" ? "rtl" : "ltr"}>
      <div className="page-heading overview-heading">
        <div>
          <h1>{text.title}</h1>
          <p>{text.subtitle}</p>
        </div>
      </div>

      {liveError ? (
        <p role="alert" className="empty-search">
          {liveError === "Setup status could not be loaded." || liveError === "سیٹ اپ کی حالت لوڈ نہیں ہو سکی۔" ? text.loadFailed : liveError}
        </p>
      ) : null}
      {!live && !liveError ? <p className="empty-search">{text.loading}</p> : null}

      <section className="kpi-grid overview-metrics" aria-label={text.summary}>
        {CARDS.map((card) => (
          <Link className="kpi-card overview-stat" key={card.label} to={card.to}>
            <div className="kpi-top">
              <span>{text[card.label]}</span>
            </div>
            <strong className="kpi-value">{counts.get(card.source) ?? (live ? "0" : "—")}</strong>
            <span className="overview-stat-arrow" aria-hidden="true">
              →
            </span>
          </Link>
        ))}
      </section>

      <section className="overview-unfinished" aria-labelledby="unfinished-setup-title">
        <div className="overview-unfinished-head">
          <h2 id="unfinished-setup-title">{text.unfinished}</h2>
        </div>
        <div className="overview-unfinished-grid">
          {UNFINISHED.map((card) => (
            <Link className="kpi-card overview-stat overview-unfinished-card" key={card.key} to={card.to}>
              <div className="kpi-top">
                <span>{text[card.label]}</span>
              </div>
              <strong className="kpi-value">{unfinished.get(card.key) ?? (live ? "0" : "—")}</strong>
              <small className="overview-unfinished-hint">{text[card.hint]}</small>
              <span className="overview-stat-arrow" aria-hidden="true">
                →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

import { useEffect, useState, type KeyboardEvent } from "react";
import { reportingCoverageLabel } from "../../results/reportingCoverage";
import { PAKISTAN_MAP_VIEW, PAKISTAN_REGIONS, regionIdForName } from "./pakistanMap";

export type ProvinceReport = {
  name: string;
  percent: number | null;
  reported: number;
  total: number;
  awaiting: number;
};

type Copy = {
  geoTitle: string;
  map: string;
  table: string;
  view: string;
  selectProvince: string;
  reportedOf: string;
  stationsWord: string;
  noStations: string;
  region: string;
  totalCol: string;
  reportedCol: string;
  awaitingCol: string;
  percent: string;
  noProvince: string;
};

const REGION_UR: Record<string, string> = {
  punjab: "پنجاب",
  sindh: "سندھ",
  "khyber-pakhtunkhwa": "خیبر پختونخوا",
  balochistan: "بلوچستان",
  islamabad: "اسلام آباد",
  "gilgit-baltistan": "گلگت بلتستان",
  "azad-kashmir": "آزاد کشمیر",
};

function reportKey(name: string) {
  return regionIdForName(name) ?? `name:${name}`;
}

function percentLabel(reported: number, total: number, unavailable = "N/A") {
  return reportingCoverageLabel(reported, total, unavailable);
}

function coverageWidth(reported: number, total: number) {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, (reported / total) * 100));
}

function formatCount(value: number) {
  return value.toLocaleString("en-US");
}

export function GeographicReporting({
  reports,
  language,
  text,
}: {
  reports: ProvinceReport[];
  language: "EN" | "UR";
  text: Copy;
}) {
  const [view, setView] = useState<"map" | "table">("map");
  const [selected, setSelected] = useState<string | null>(null);
  const [liveSummary, setLiveSummary] = useState("");
  const labelFor = (name: string) => {
    const id = regionIdForName(name);
    if (language === "UR" && id && REGION_UR[id]) return REGION_UR[id];
    return name;
  };
  const regionLabel = (id: string, name: string) => (language === "UR" && REGION_UR[id] ? REGION_UR[id] : name);
  const selectedReport = reports.find((row) => reportKey(row.name) === selected) ?? null;
  const selectedRegion = PAKISTAN_REGIONS.find((region) => region.id === selected) ?? null;
  const summaryName = selectedReport
    ? labelFor(selectedReport.name)
    : selectedRegion
      ? regionLabel(selectedRegion.id, selectedRegion.name)
      : text.selectProvince;
  const summaryReported = selectedReport?.reported ?? 0;
  const summaryTotal = selectedReport?.total ?? 0;
  const unavailable = language === "UR" ? "دستیاب نہیں" : "N/A";
  const summaryDetail = selected
    ? `${selectedReport ? percentLabel(selectedReport.reported, selectedReport.total, unavailable) : unavailable} · ${
        selectedReport && selectedReport.total > 0
          ? `${formatCount(summaryReported)} ${text.reportedOf} ${formatCount(summaryTotal)} ${text.stationsWord}`
          : text.noStations
      }`
    : "";
  useEffect(() => {
    if (!selected) {
      setLiveSummary("");
      return;
    }
    setLiveSummary(summaryDetail ? `${summaryName} ${summaryDetail}` : summaryName);
  }, [selected, selectedReport?.name, language]);

  function choose(key: string) {
    setSelected(key);
  }

  function onRegionKey(event: KeyboardEvent, key: string) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    choose(key);
  }

  return (
    <article className="party-command-panel party-command-geo" aria-label={text.geoTitle}>
      <header className="party-geo-head">
        <h2>{text.geoTitle}</h2>
        <div className="party-geo-toggle" role="group" aria-label={text.view}>
          <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>{text.map}</button>
          <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>{text.table}</button>
        </div>
      </header>

      {view === "map" ? (
        <div className="party-geo-body">
          <div className="party-geo-map-wrap">
            <svg
              className="party-geo-map"
              viewBox={`0 0 ${PAKISTAN_MAP_VIEW.width} ${PAKISTAN_MAP_VIEW.height}`}
              role="group"
              aria-label={text.geoTitle}
            >
              {PAKISTAN_REGIONS.map((region) => (
                <path
                  key={region.id}
                  d={region.path}
                  className={selected === region.id ? "is-selected" : undefined}
                  tabIndex={region.id === "islamabad" ? -1 : 0}
                  role={region.id === "islamabad" ? undefined : "button"}
                  aria-pressed={region.id === "islamabad" ? undefined : selected === region.id}
                  aria-label={region.id === "islamabad" ? undefined : regionLabel(region.id, region.name)}
                  onClick={() => choose(region.id)}
                  onKeyDown={(event) => onRegionKey(event, region.id)}
                />
              ))}
              <circle
                className={selected === "islamabad" ? "is-selected" : undefined}
                cx="227"
                cy="67.5"
                r="5.5"
                tabIndex={0}
                role="button"
                aria-pressed={selected === "islamabad"}
                aria-label={regionLabel("islamabad", "Islamabad")}
                onClick={() => choose("islamabad")}
                onKeyDown={(event) => onRegionKey(event, "islamabad")}
              />
            </svg>
            <p className="party-geo-summary">
              <strong>{summaryName}</strong>
              {selected ? <span>{summaryDetail}</span> : null}
            </p>
            <p className="sr-only" aria-live="polite">{liveSummary}</p>
          </div>
          {reports.length === 0 ? <p>{text.noProvince}</p> : (
            <ul className="party-geo-list">
              {reports.map((row) => {
                const key = reportKey(row.name);
                return (
                  <li key={row.name}>
                    <button
                      type="button"
                      className={selected === key ? "is-selected" : undefined}
                      aria-pressed={selected === key}
                      onClick={() => choose(key)}
                    >
                      <span>{labelFor(row.name)}</span>
                      <strong dir="ltr">{percentLabel(row.reported, row.total, language === "UR" ? "دستیاب نہیں" : "N/A")}</strong>
                      <small>{formatCount(row.reported)} / {formatCount(row.total)}</small>
                      <i><b style={{ width: `${coverageWidth(row.reported, row.total)}%` }} /></i>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="party-geo-table-wrap">
          {reports.length === 0 ? <p>{text.noProvince}</p> : (
            <table className="party-geo-table">
              <colgroup>
                <col className="is-region" />
                <col className="is-num" />
                <col className="is-num" />
                <col className="is-num" />
                <col className="is-pct" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">{text.region}</th>
                  <th scope="col">{text.totalCol}</th>
                  <th scope="col">{text.reportedCol}</th>
                  <th scope="col">{text.awaitingCol}</th>
                  <th scope="col">{text.percent}</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((row) => {
                  const key = reportKey(row.name);
                  const width = coverageWidth(row.reported, row.total);
                  return (
                    <tr
                      key={row.name}
                      className={selected === key ? "is-selected" : undefined}
                      tabIndex={0}
                      role="button"
                      aria-pressed={selected === key}
                      onClick={() => choose(key)}
                      onKeyDown={(event) => onRegionKey(event, key)}
                    >
                      <th scope="row">{labelFor(row.name)}</th>
                      <td>{formatCount(row.total)}</td>
                      <td>{formatCount(row.reported)}</td>
                      <td>{formatCount(row.awaiting)}</td>
                      <td>
                        <span className="party-geo-pct">
                          <strong dir="ltr">{percentLabel(row.reported, row.total, language === "UR" ? "دستیاب نہیں" : "N/A")}</strong>
                          <i aria-hidden="true"><b style={{ width: `${width}%` }} /></i>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </article>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { formatTileMargin, type HalqaStanding } from "../../results/candidateOverviewMath";
import { halqaTileStatus, type HalqaTile } from "../partyHalqaData";

export type MarginChartCopy = {
  marginChart: string;
  marginOutside: string;
  candidate: string;
  reportedStations: string;
  votesCount: string;
  stationsWord: string;
  ahead: string;
  behind: string;
  tied: string;
  waiting: string;
  disputed: string;
};

type ChartKind = "lead" | "deficit" | "tie" | "marker";

type ChartRow = {
  row: HalqaTile;
  kind: ChartKind;
};

let chartEntrancePlayed = false;

function plotSize() {
  return window.matchMedia("(max-width: 720px)").matches ? 128 : 168;
}

function hasNumericMargin(row: HalqaTile) {
  return row.margin !== null && Number.isFinite(row.margin);
}

function chartKind(row: HalqaTile): ChartKind {
  if (row.state === "waiting" || row.state === "disputed") return "marker";
  if (!hasNumericMargin(row)) return "marker";
  if (row.state === "tied") return row.margin === 0 ? "tie" : "marker";
  if ((row.margin ?? 0) > 0) return "lead";
  if ((row.margin ?? 0) < 0) return "deficit";
  return "tie";
}

function sortChartRows(rows: HalqaTile[]): ChartRow[] {
  const mapped = rows.map((row) => ({ row, kind: chartKind(row) }));
  const ranked = mapped
    .filter((item) => item.kind !== "marker")
    .sort((left, right) => (right.row.margin ?? 0) - (left.row.margin ?? 0) || left.row.code.localeCompare(right.row.code));
  const outside = mapped
    .filter((item) => item.kind === "marker")
    .sort((left, right) => left.row.code.localeCompare(right.row.code));
  return [...ranked, ...outside];
}

function axisMax(items: ChartRow[]) {
  const peak = Math.max(
    0,
    ...items.filter((item) => item.kind === "lead" || item.kind === "deficit").map((item) => Math.abs(item.row.margin ?? 0)),
  );
  if (peak <= 1000) return 1000;
  return Math.ceil(peak / 1000) * 1000;
}

function formatAxis(value: number) {
  if (value === 0) return "0";
  const amount = Math.abs(value).toLocaleString("en-US");
  return value > 0 ? `+${amount}` : `−${amount}`;
}

function standingLabel(state: HalqaStanding, text: MarginChartCopy) {
  return text[state];
}

function marginLabel(row: HalqaTile, kind: ChartKind, text: MarginChartCopy) {
  if (kind === "marker" && (row.state === "waiting" || row.state === "disputed" || !hasNumericMargin(row))) {
    return hasNumericMargin(row) && row.state !== "waiting"
      ? `${standingLabel(row.state, text)} · ${formatTileMargin(row.margin, row.state)}`
      : standingLabel(row.state, text);
  }
  return formatTileMargin(row.margin, row.state);
}

function summaryLabel(row: HalqaTile, kind: ChartKind, text: MarginChartCopy) {
  const reported = halqaTileStatus(row).reportedStations;
  const total = row.party?.totalStations ?? row.totalStations;
  const stations = `${reported ?? "—"}/${total ?? "—"} ${text.stationsWord}`;
  if (row.state === "waiting" || kind === "marker") {
    return `${row.code} · ${standingLabel(row.state, text)} · ${stations}`;
  }
  return `${row.code} · ${formatTileMargin(row.margin, row.state)} ${text.votesCount} · ${stations}`;
}

export function PartyHalqaMarginChart({
  rows,
  text,
  selectedContestId,
  onOpen,
}: {
  rows: HalqaTile[];
  text: MarginChartCopy;
  selectedContestId: string;
  onOpen: (contestId: string) => void;
}) {
  const items = useMemo(() => sortChartRows(rows), [rows]);
  const [plot, setPlot] = useState(plotSize);
  const half = plot / 2;
  const scale = axisMax(items);
  const ticks = [scale, scale / 2, 0, -scale / 2, -scale];
  const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [entering, setEntering] = useState(() => !chartEntrancePlayed && !reduceMotion);
  const [activeId, setActiveId] = useState("");
  const [tip, setTip] = useState<{ contestId: string; left: number; top: number } | null>(null);
  const chartRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const summaryId = activeId || selectedContestId;
  const summaryItem = summaryId ? items.find((item) => item.row.contestId === summaryId) : null;
  const tipItem = tip ? items.find((item) => item.row.contestId === tip.contestId) : null;

  useEffect(() => {
    if (activeId && !items.some((item) => item.row.contestId === activeId)) setActiveId("");
    if (tip && !items.some((item) => item.row.contestId === tip.contestId)) setTip(null);
  }, [items, activeId, tip]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const sync = () => setPlot(media.matches ? 128 : 168);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (!entering) return;
    chartEntrancePlayed = true;
    const timer = window.setTimeout(() => setEntering(false), 1500);
    return () => window.clearTimeout(timer);
  }, [entering]);

  const tickTop = (value: number) => half - (value / scale) * half;

  const showTip = (contestId: string, target: HTMLElement) => {
    const chart = chartRef.current;
    if (!chart) return;
    const chartBox = chart.getBoundingClientRect();
    const barBox = target.getBoundingClientRect();
    const raw = barBox.left - chartBox.left + barBox.width / 2;
    const left = Math.min(Math.max(raw, 88), Math.max(88, chartBox.width - 88));
    setTip({ contestId, left, top: barBox.top - chartBox.top });
  };

  return (
    <section ref={chartRef} className={`party-margin-chart${entering ? " is-entering" : ""}`} aria-label={text.marginChart} dir="ltr">
      <header>
        <h3>{text.marginChart}</h3>
      </header>
      <div className="party-margin-chart-body">
        <div className="party-margin-chart-axis" style={{ height: plot }} aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ top: tickTop(tick) }}>{formatAxis(tick)}</span>
          ))}
        </div>
        <div className="party-margin-chart-scroll" ref={scrollRef}>
          <div className="party-margin-chart-plot" style={{ minWidth: Math.max(items.length * 22, 240), minHeight: plot }}>
            {ticks.map((tick) => (
              <div
                key={tick}
                className={`party-margin-chart-grid${tick === 0 ? " is-zero" : ""}`}
                style={{ top: tickTop(tick) }}
                aria-hidden="true"
              />
            ))}
            {items.map((item, index) => {
              const ranked = item.kind !== "marker";
              const prev = items[index - 1];
              const showSplit = !ranked && (!prev || prev.kind !== "marker");
              const height =
                item.kind === "lead" || item.kind === "deficit"
                  ? Math.max(4, Math.round((Math.abs(item.row.margin ?? 0) / scale) * half))
                  : item.kind === "tie"
                    ? 6
                    : 16;
              const reported = halqaTileStatus(item.row).reportedStations;
              const label = summaryLabel(item.row, item.kind, text);
              return (
                <div key={item.row.contestId} className={`party-margin-chart-slot${showSplit ? " is-split" : ""}`}>
                  {showSplit ? <span className="party-margin-chart-outside">{text.marginOutside}</span> : null}
                  <button
                    type="button"
                    className={`party-margin-chart-bar is-${item.kind} is-${item.row.state}${selectedContestId === item.row.contestId ? " is-selected" : ""}`}
                    aria-label={`${item.row.code}, ${item.row.candidateName.trim() || text.candidate}, ${label}, ${text.reportedStations} ${reported ?? "—"}`}
                    onMouseEnter={(event) => {
                      setActiveId(item.row.contestId);
                      showTip(item.row.contestId, event.currentTarget);
                    }}
                    onMouseLeave={() => {
                      setActiveId("");
                      setTip(null);
                    }}
                    onFocus={(event) => {
                      setActiveId(item.row.contestId);
                      showTip(item.row.contestId, event.currentTarget);
                    }}
                    onBlur={() => {
                      setActiveId("");
                      setTip(null);
                    }}
                    onClick={() => onOpen(item.row.contestId)}
                  >
                    <span className="party-margin-chart-col" style={{ height: plot }}>
                      <i
                        style={
                          item.kind === "lead"
                            ? { height, bottom: half }
                            : item.kind === "deficit"
                              ? { height, top: half }
                              : { height, top: half - height / 2 }
                        }
                      />
                    </span>
                    <span className="party-margin-chart-code">{item.row.code}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <p className="party-margin-chart-summary" aria-live="polite">
        {summaryItem ? summaryLabel(summaryItem.row, summaryItem.kind, text) : "\u00a0"}
      </p>
      {tipItem && tip ? (
        <div className="party-margin-chart-tip" style={{ left: tip.left, top: tip.top }} role="tooltip">
          <strong>{tipItem.row.code}</strong>
          <span>{tipItem.row.candidateName.trim() || text.candidate}</span>
          <span>{marginLabel(tipItem.row, tipItem.kind, text)}</span>
          <span>
            {text.reportedStations}: {halqaTileStatus(tipItem.row).reportedStations ?? "—"}
          </span>
        </div>
      ) : null}
    </section>
  );
}

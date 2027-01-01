import { useLanguage } from "../../app/providers/LanguageContext";
import { sharedText } from "../../shared/language/sharedLabels";
import { FinalMark } from "./FinalMark";
import { reportingCoverageLabel } from "./reportingCoverage";

type ConstituencyTileProps = {
  code: string;
  rank: string;
  margin: string;
  reportedStations: number | null;
  totalStations: number | null;
  countingFinal: boolean;
  candidateName: string;
  dimmed: boolean;
  background: string;
  color: string;
  ariaLabel: string;
  onClick: () => void;
  contestId?: string;
  selected?: boolean;
};

export function ConstituencyTile({
  code,
  rank,
  margin,
  reportedStations,
  totalStations,
  countingFinal,
  candidateName,
  dimmed,
  background,
  color,
  ariaLabel,
  onClick,
  contestId,
  selected,
}: ConstituencyTileProps) {
  const { language } = useLanguage();
  const labels = sharedText(language);
  const coverage = reportingCoverageLabel(reportedStations, totalStations, labels.na);
  const name = candidateName.trim() || "—";
  const digits = margin.replace(/\D/g, "").length;
  const marginScale = digits >= 8 ? " is-d8" : digits === 7 ? " is-d7" : digits === 6 ? " is-d6" : digits === 5 ? " is-d5" : digits === 4 ? " is-d4" : "";
  return (
    <div className="party-command-seat">
      <button
        type="button"
        className={`party-command-tile cand-halqa-tile${rank.length > 4 ? " is-compact" : ""}${dimmed ? " is-dimmed" : ""}${countingFinal ? " is-final" : ""}${selected ? " is-selected" : ""}`}
        style={{ background, color }}
        aria-label={`${ariaLabel}, ${coverage} ${labels.reportedAria}`}
        data-contest-id={contestId}
        onClick={onClick}
      >
        <span className={`constituency-code${code.length > 8 ? " is-long" : ""}`} dir="ltr">{code}</span>
        <i className="constituency-split" aria-hidden="true" />
        <strong className={`constituency-rank${rank.length > 4 ? " is-long" : ""}`}>{rank}</strong>
        <small className={`constituency-margin${marginScale}`} title={margin} dir="ltr">{margin}</small>
        <strong className="constituency-coverage" dir="ltr">{coverage}</strong>
        <small className="constituency-reported">{labels.reported}</small>
        {countingFinal ? <FinalMark /> : null}
      </button>
      <p className="party-command-candidate" title={name === "—" ? undefined : name}>{name}</p>
    </div>
  );
}

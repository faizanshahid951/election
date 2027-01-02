import type { HalqaStanding } from "../../results/candidateOverviewMath";
import { assemblyResultSummary, type AssemblyResultFilter } from "./assemblyResultCounts";

type ResultCopy = {
  resultSummary: string;
  finalAhead: string;
  finalBehind: string;
  finalEqual: string;
  incomplete: string;
  finalDisputed: string;
};

type AssemblyResultCardsProps = {
  rows: { state: HalqaStanding }[];
  text: ResultCopy;
  selected?: AssemblyResultFilter | "";
  onSelect?: (kind: AssemblyResultFilter) => void;
};

export function AssemblyResultCards({ rows, text, selected = "", onSelect }: AssemblyResultCardsProps) {
  const counts = assemblyResultSummary(rows);
  const cards = [
    { id: "ahead" as const, label: text.finalAhead, count: counts.ahead, className: "is-ahead" },
    { id: "behind" as const, label: text.finalBehind, count: counts.behind, className: "is-behind" },
    { id: "equal" as const, label: text.finalEqual, count: counts.equal, className: "is-tied" },
    { id: "incomplete" as const, label: text.incomplete, count: counts.incomplete, className: "is-incomplete" },
  ];
  return (
    <div className="party-command-result" aria-label={text.resultSummary}>
      <div className="party-command-standings is-compact is-result">
        {cards.map((card) => (
          <button
            key={card.id}
            type="button"
            className={card.className}
            aria-pressed={selected === card.id}
            onClick={() => onSelect?.(card.id)}
          >
            <span>{card.label}</span>
            <strong>{card.count.toLocaleString("en-US")}</strong>
          </button>
        ))}
        {counts.disputed > 0 ? (
          <article className="is-disputed">
            <span>{text.finalDisputed}</span>
            <strong>{counts.disputed.toLocaleString("en-US")}</strong>
          </article>
        ) : null}
      </div>
    </div>
  );
}

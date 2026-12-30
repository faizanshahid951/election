import type { HalqaStanding } from "../../results/candidateOverviewMath";
import { assemblyResultSummary } from "./assemblyResultCounts";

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
};

export function AssemblyResultCards({ rows, text }: AssemblyResultCardsProps) {
  const counts = assemblyResultSummary(rows);
  const cards = [
    { id: "ahead", label: text.finalAhead, count: counts.ahead, className: "is-ahead" },
    { id: "behind", label: text.finalBehind, count: counts.behind, className: "is-behind" },
    { id: "equal", label: text.finalEqual, count: counts.equal, className: "is-tied" },
    { id: "incomplete", label: text.incomplete, count: counts.incomplete, className: "is-incomplete" },
  ];
  return (
    <div className="party-command-result" aria-label={text.resultSummary}>
      <div className="party-command-standings is-compact is-result">
        {cards.map((card) => (
          <article key={card.id} className={card.className}>
            <span>{card.label}</span>
            <strong>{card.count.toLocaleString("en-US")}</strong>
          </article>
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

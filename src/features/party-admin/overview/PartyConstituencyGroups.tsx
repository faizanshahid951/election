import { useMemo, type ComponentProps } from "react";
import { useShell } from "../../../app/layout/shellContext";
import { displayRank } from "../../../shared/language/sharedLabels";
import { AssemblyResultCards } from "./AssemblyResultCards";
import { assemblyResultKind, type AssemblyResultFilter } from "./assemblyResultCounts";
import { formatTileMargin, performanceStanding, type HalqaStanding } from "../../results/candidateOverviewMath";
import { constituencySections } from "../constituencyGroups";
import { ConstituencyTile } from "../../results/ConstituencyTile";
import { halqaTileStatus, type HalqaTile } from "../partyHalqaData";

type GroupsCopy = ComponentProps<typeof AssemblyResultCards>["text"] & {
  provincialAssemblies: string;
  noMatch: string;
  candidate: string;
  votesCount: string;
  countingFinal: string;
  showMore: string;
  showLess: string;
};

type GroupPreview = {
  rows: HalqaTile[];
  canToggle: boolean;
  expanded: boolean;
};

type PartyConstituencyGroupsProps = {
  tiles: HalqaTile[];
  text: GroupsCopy;
  appearance: Record<HalqaStanding, { color: string; ink: string }>;
  standingFilter: HalqaStanding | "";
  assemblyFilter: { groupId: string; kind: AssemblyResultFilter } | null;
  onAssemblyFilter: (groupId: string, kind: AssemblyResultFilter) => void;
  groupPreview: (groupId: string, rows: HalqaTile[]) => GroupPreview;
  onToggleGroup: (groupId: string) => void;
  onOpenHalqa: (path: string) => void;
  selectedContestId?: string;
};

function countLabel(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : String(value);
}

function resultRows(rows: HalqaTile[]) {
  return rows.map((row) => ({
    state: performanceStanding(row.state, row.position),
  }));
}

export function PartyConstituencyGroups({
  tiles,
  text,
  appearance: appearances,
  standingFilter,
  assemblyFilter,
  onAssemblyFilter,
  groupPreview,
  onToggleGroup,
  onOpenHalqa,
  selectedContestId = "",
}: PartyConstituencyGroupsProps) {
  const { language } = useShell();
  const groups = useMemo(
    () => constituencySections(tiles, text.provincialAssemblies, language),
    [tiles, text.provincialAssemblies, language],
  );

  const renderConstituencyTiles = (groupId: string, rows: HalqaTile[]) => (
    <div className="party-command-tiles">
      {rows.map((row) => {
        const { countingFinal, reportedStations } = halqaTileStatus(row);
        const standing = performanceStanding(row.state, row.position);
        const appearance = appearances[standing];
        const dimmed = standingFilter
          ? row.state !== standingFilter
          : Boolean(assemblyFilter && (assemblyFilter.groupId !== groupId || assemblyResultKind(standing) !== assemblyFilter.kind));
        return (
          <ConstituencyTile
            key={row.contestId}
            contestId={row.contestId}
            selected={selectedContestId === row.contestId}
            code={row.code}
            rank={displayRank(row.position, language)}
            margin={formatTileMargin(row.margin, row.state)}
            reportedStations={reportedStations}
            totalStations={row.party?.totalStations ?? row.totalStations}
            countingFinal={countingFinal}
            candidateName={row.candidateName}
            dimmed={dimmed}
            background={appearance.color}
            color={appearance.ink}
            ariaLabel={`${row.code}, ${row.candidateName || text.candidate}, ${displayRank(row.position, language)}, ${formatTileMargin(row.margin, row.state)}, ${countLabel(row.ownVotes)} ${text.votesCount}${countingFinal ? `, ${text.countingFinal}` : ""}`}
            onClick={() => onOpenHalqa(`/party-admin/dashboard/contests/${row.contestId}`)}
          />
        );
      })}
    </div>
  );

  const renderGroupTiles = (groupId: string, rows: HalqaTile[]) => {
    const { rows: shown, canToggle, expanded } = groupPreview(groupId, rows);
    return (
      <>
        {renderConstituencyTiles(groupId, shown)}
        {canToggle ? (
          <button
            type="button"
            className="party-command-show-more"
            aria-expanded={expanded}
            onClick={() => onToggleGroup(groupId)}
          >
            {expanded ? text.showLess : text.showMore}
          </button>
        ) : null}
      </>
    );
  };

  return (
    <>
      {groups.length === 0 ? <p className="party-command-note">{text.noMatch}</p> : null}
      <div className="party-command-groups">
        {groups.map((group) => group.kind === "provincial" ? (
          <section key={group.id} className="party-command-provinces">
            <h3>{group.heading}</h3>
            {group.provinces.map((provinceGroup) => (
              <section key={provinceGroup.id} className="party-command-province">
                <div className="party-command-assembly">
                  <div className="party-command-assembly-main">
                    <h4>{provinceGroup.heading} <span>{provinceGroup.rows.length.toLocaleString("en-US")}</span></h4>
                    {renderGroupTiles(provinceGroup.id, provinceGroup.rows)}
                  </div>
                  <AssemblyResultCards
                    rows={resultRows(provinceGroup.rows)}
                    text={text}
                    selected={assemblyFilter?.groupId === provinceGroup.id ? assemblyFilter.kind : ""}
                    onSelect={(kind) => onAssemblyFilter(provinceGroup.id, kind)}
                  />
                </div>
              </section>
            ))}
          </section>
        ) : (
          <section key={group.id} className="party-command-assembly">
            <div className="party-command-assembly-main">
              <h3>{group.heading} <span>{group.rows.length.toLocaleString("en-US")}</span></h3>
              {renderGroupTiles(group.id, group.rows)}
            </div>
            <AssemblyResultCards
              rows={resultRows(group.rows)}
              text={text}
              selected={assemblyFilter?.groupId === group.id ? assemblyFilter.kind : ""}
              onSelect={(kind) => onAssemblyFilter(group.id, kind)}
            />
          </section>
        ))}
      </div>
    </>
  );
}

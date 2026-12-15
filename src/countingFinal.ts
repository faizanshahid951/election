/** A constituency is final only when every station, including unassigned stations, has an accepted final count. */
export function constituencyCountingIsFinal(finalizedStations: number, totalStations: number) {
  return Number.isInteger(finalizedStations)
    && Number.isInteger(totalStations)
    && totalStations > 0
    && finalizedStations === totalStations;
}

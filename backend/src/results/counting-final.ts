import { CountingStatus, NumericalStatus } from '@prisma/client';

/** Counting is final only when the station is completed and still has an accepted final result. */
export function stationCountingIsFinal(input: {
  countingStatus: CountingStatus | string;
  hasAcceptedFinalResult: boolean;
  finalNumericalStatus?: NumericalStatus | string | null;
}) {
  if (input.countingStatus !== CountingStatus.COMPLETED || !input.hasAcceptedFinalResult) return false;
  return input.finalNumericalStatus !== NumericalStatus.REJECTED_VALIDATION_FAILED;
}

/** Exact station counts. A percentage, a provisional report, or an empty constituency is not final. */
export function constituencyCountingIsFinal(finalizedStations: number, totalStations: number) {
  return Number.isInteger(finalizedStations)
    && Number.isInteger(totalStations)
    && totalStations > 0
    && finalizedStations === totalStations;
}

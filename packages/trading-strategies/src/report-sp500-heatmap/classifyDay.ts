type DayClassification = 'Green' | 'Red' | 'Mixed';

export const GREEN_RETURN_THRESHOLD_PCT = 0.3;

export const RED_RETURN_THRESHOLD_PCT = -0.3;

export const GREEN_BREADTH_THRESHOLD_PCT = 55;

export const RED_BREADTH_THRESHOLD_PCT = 45;

export function classifyDay(equalWeightedReturnPct: number, breadthPct: number): DayClassification {
  if (equalWeightedReturnPct < RED_RETURN_THRESHOLD_PCT && breadthPct < RED_BREADTH_THRESHOLD_PCT) {
    return 'Red';
  }
  if (equalWeightedReturnPct > GREEN_RETURN_THRESHOLD_PCT && breadthPct > GREEN_BREADTH_THRESHOLD_PCT) {
    return 'Green';
  }
  return 'Mixed';
}

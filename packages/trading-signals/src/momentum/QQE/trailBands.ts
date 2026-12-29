export type QQEBands = {
  isUp: boolean;
  longband: number;
  shortband: number;
};

/** Starting on the band and leaving it counts as a cross, merely touching it does not. */
function hasCrossed(previousLine: number, line: number, previousBand: number | undefined, band: number) {
  return (
    previousBand !== undefined &&
    ((line > band && previousLine <= previousBand) || (line < band && previousLine >= previousBand))
  );
}

type TrailBandsOptions = {
  /** Distance the bands keep from the smoothed RSI */
  offset: number;
  penultimateBands: QQEBands | undefined;
  previousBands: QQEBands | undefined;
  previousRsiMa: number;
  rsiMa: number;
};

export function trailBands({
  offset,
  penultimateBands,
  previousBands,
  previousRsiMa,
  rsiMa,
}: TrailBandsOptions): QQEBands {
  const newLongband = rsiMa - offset;
  const newShortband = rsiMa + offset;

  if (previousBands === undefined) {
    // The very first pair of bands has no history to trail against, and the reference formulation starts long
    return {isUp: true, longband: newLongband, shortband: newShortband};
  }

  // Each band only ratchets toward the smoothed RSI while the line stays on its side; any break resets it
  const longband =
    previousRsiMa > previousBands.longband && rsiMa > previousBands.longband
      ? Math.max(previousBands.longband, newLongband)
      : newLongband;
  const shortband =
    previousRsiMa < previousBands.shortband && rsiMa < previousBands.shortband
      ? Math.min(previousBands.shortband, newShortband)
      : newShortband;

  /*
   * The trend flips when the smoothed RSI crosses the band of the bar before, which compares
   * the current reading against the band values of the two preceding bars. A cross of the
   * upper band flips long before a cross of the lower band is considered, matching the
   * precedence of the reference formulation.
   */
  const hasCrossedShortband = hasCrossed(previousRsiMa, rsiMa, penultimateBands?.shortband, previousBands.shortband);
  const hasCrossedLongband = hasCrossed(previousRsiMa, rsiMa, penultimateBands?.longband, previousBands.longband);
  const isUp = hasCrossedShortband ? true : hasCrossedLongband ? false : previousBands.isUp;

  return {isUp, longband, shortband};
}

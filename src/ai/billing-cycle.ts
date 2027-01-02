// AI limits reset every 30 days from the day the user became Pro, or on the
// first of the month when that day is unknown.
const CYCLE_LENGTH_MS = 30 * 24 * 60 * 60 * 1000;

export function currentCycleStart(proSince: Date | null) {
  if (!proSince) {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    return monthStart.toISOString().slice(0, 10);
  }
  const anchor = new Date(proSince).getTime();
  const cyclesElapsed = Math.floor((Date.now() - anchor) / CYCLE_LENGTH_MS);
  return new Date(anchor + cyclesElapsed * CYCLE_LENGTH_MS)
    .toISOString()
    .slice(0, 10);
}

export function cycleResetAt(cycleStart: string, anchor: Date | null) {
  const reset = new Date(cycleStart + 'T00:00:00Z');
  if (!anchor) reset.setUTCMonth(reset.getUTCMonth() + 1);
  else
    reset.setTime(
      reset.getTime() + CYCLE_LENGTH_MS + (anchor.getTime() % 86400000),
    );
  return reset.toISOString();
}

/** Prorate a monthly amount by payable days. Rounds to nearest paisa. */
export function prorate(
  amount: number,
  payableDays: number,
  monthWorkingDays: number,
): number {
  if (monthWorkingDays <= 0) return 0;
  if (payableDays <= 0) return 0;
  return Math.round(((amount * payableDays) / monthWorkingDays) * 100) / 100;
}

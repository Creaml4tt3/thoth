/** Milliseconds from `now` to the next local midnight, when the Tasks view's groups move over (spec 5.3). */
export function msToMidnight(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
}

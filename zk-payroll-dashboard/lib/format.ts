export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";
export const date = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
// Time left in seconds, in its two largest units.
export function countdown(left: bigint) {
  const days = left / 86400n;
  const hours = left / 3600n;
  if (days) return days + "d " + (hours % 24n) + "h";
  if (hours) return hours + "h " + ((left / 60n) % 60n) + "m";
  return left / 60n + "m " + (left % 60n) + "s";
}

export const message = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";
export const date = (seconds: bigint) =>
  new Date(Number(seconds) * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });

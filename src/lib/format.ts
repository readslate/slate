// formatDate renders an ISO timestamp as "Sep 14, 2026". Returns undefined
// for missing or unparseable input so callers can omit the field entirely.
export function formatDate(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// formatReadTime renders a minutes value as "12 min"; undefined when absent.
export function formatReadTime(minutes: number | null | undefined): string | undefined {
  if (minutes == null || minutes <= 0) return undefined;
  return `${minutes} min`;
}

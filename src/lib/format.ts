// formatDate renders an ISO timestamp as "Sep 14, 2026". Returns undefined
// for missing or unparseable input so callers can omit the field entirely.
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

export function formatDate(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const d = dateOnly.test(iso)
    ? new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
    : new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function dateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : "";
}

// formatReadTime renders a minutes value as "12 min"; undefined when absent.
export function formatReadTime(minutes: number | null | undefined): string | undefined {
  if (minutes == null || minutes <= 0) return undefined;
  return `${minutes} min`;
}

export function formatSavedAge(iso: string, now = Date.now()): string | undefined {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(minutes)) return undefined;
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 365)}y ago`;
}

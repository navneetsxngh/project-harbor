// Words and small checks for the staff console (F7). The database decides
// every rule (public.staff_overview, public.set_daily_cap,
// public.set_connector_mode); this only turns its answers into text.

export const CONNECTOR_LABELS: Record<string, string> = {
  email: "Email sending",
  job_board: "Job boards",
  payments: "Payments",
  staff_alerts: "Staff alerts",
};

export type CapSummary = { opened: number; cap: number; left: number; pct: number; reached: boolean; text: string };

/** Records opened today by every customer together, against the daily cap. */
export function capSummary(opened: number, cap: number): CapSummary {
  const left = Math.max(cap - opened, 0);
  const reached = opened >= cap;
  const pct = cap > 0 ? Math.min(100, Math.round((opened / cap) * 100)) : 100;
  return {
    opened,
    cap,
    left,
    pct,
    reached,
    text: reached ? `${opened} of ${cap} opened today · cap reached, new opens stopped` : `${opened} of ${cap} opened today · ${left} left`,
  };
}

/** A whole number of at least 1, or null. The database checks again. */
export function parseCap(raw: string): number | null {
  const v = raw.trim();
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export function settingsErrorMessage(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "42501":
      return "Only a Staff admin can change settings.";
    case "P0001":
    case "22023":
      return message ?? "That did not work. Try again.";
    default:
      return "That did not work. Try again.";
  }
}

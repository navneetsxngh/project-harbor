// The staff alert connector (rule 6.4). Staff alerts (a new request, the
// daily cap reached) are first rows in public.staff_alerts, saved with their
// mode and claimed with a one-time token. This delivers one claimed alert.
//
// Test mode is the only mode: it delivers nothing and never says it did. Staff
// see alerts on the staff overview. Live mode is refused with the reason.
import { type ConnectorMode, requireTestMode } from "./mode";

export { LIVE_MODE_REFUSED } from "./mode";

export type StaffAlertKind = "request_created" | "daily_cap_reached";
export type OutgoingAlert = { alertId: number; kind: StaffAlertKind | string; mode: ConnectorMode | string };
export type AlertDelivery = { ok: true; delivered: false } | { ok: false; error: string };

export async function deliverStaffAlert(alert: OutgoingAlert): Promise<AlertDelivery> {
  requireTestMode(alert.mode);
  // Test mode: nothing leaves this machine.
  return { ok: true, delivered: false };
}

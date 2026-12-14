// Sends saved staff alerts through the staff alert connector, as the signed-in
// user (never service_role). The database decides which alerts this user may
// claim: a customer's server only the alerts its own company caused (its new
// requests, the daily cap it hit), staff any. Each alert is claimed once with
// a token and finished once, so staff are alerted at most once.
import type { SupabaseClient } from "@supabase/supabase-js";
import { type AlertDelivery, deliverStaffAlert } from "./connectors/staff-alerts";

type Claim = { alert_id: number; claim_token: string; kind: string; mode: string };

export type DispatchResult = { claimed: number; sent: number; failed: number; error?: string };

export async function dispatchStaffAlerts(supabase: SupabaseClient, limit = 20): Promise<DispatchResult> {
  const result: DispatchResult = { claimed: 0, sent: 0, failed: 0 };
  for (let round = 0; round < 50; round++) {
    const { data, error } = await supabase.rpc("claim_staff_alerts", { p_limit: limit });
    if (error) return { ...result, error: error.message };
    const rows = (data as Claim[] | null) ?? [];
    if (rows.length === 0) break;
    result.claimed += rows.length;
    for (const row of rows) {
      let delivery: AlertDelivery;
      try {
        delivery = await deliverStaffAlert({ alertId: row.alert_id, kind: row.kind, mode: row.mode });
      } catch (e) {
        // Live mode refused (or any connector error): recorded as Failed, with the reason.
        delivery = { ok: false, error: e instanceof Error ? e.message : "The staff alert connector failed." };
      }
      const finish = await supabase.rpc("finish_staff_alert", {
        p_alert_id: row.alert_id,
        p_claim_token: row.claim_token,
        p_ok: delivery.ok,
        p_error: delivery.ok ? null : delivery.error,
      });
      if (finish.error) return { ...result, error: finish.error.message };
      if (delivery.ok) result.sent += 1;
      else result.failed += 1;
    }
  }
  return result;
}

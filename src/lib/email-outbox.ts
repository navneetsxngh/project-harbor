// Runs outgoing email through the outbox and the email connector, as the
// signed-in user (never service_role). Used by the server actions and by the
// integration tests with a signed-in API client.
//
// Campaigns: start_campaign_send (once; writes one outbox row per sendable
// recipient), then claim rows, deliver each through the connector, and finish
// each once. Two senders at once claim different rows; a double click starts
// nothing new; a retry after a crash never resends a claimed row.
import type { SupabaseClient } from "@supabase/supabase-js";
import { deliverEmail, type Delivery } from "./connectors/email";

type Claim = { outbox_id: number; claim_token: string; mode: string; test_fail: boolean };
type RpcError = { code?: string; message: string };

export type SendResult = { ok: true; status: string; claimed: number } | { ok: false; error: RpcError };

async function deliverAndFinish(supabase: SupabaseClient, row: Claim): Promise<RpcError | null> {
  let result: Delivery;
  try {
    result = await deliverEmail({ outboxId: row.outbox_id, mode: row.mode, testFail: row.test_fail });
  } catch (e) {
    // Live mode refused (or any connector error): recorded as Failed, with the reason.
    result = { ok: false, error: e instanceof Error ? e.message : "The email connector failed." };
  }
  const { error } = await supabase.rpc("finish_email", {
    p_outbox_id: row.outbox_id,
    p_claim_token: row.claim_token,
    p_ok: result.ok,
    p_error: result.ok ? null : result.error,
  });
  return error;
}

export async function runCampaignSend(supabase: SupabaseClient, campaignId: string, testFailOne = false): Promise<SendResult> {
  const start = await supabase.rpc("start_campaign_send", { p_campaign_id: campaignId, p_test_fail_one: testFailOne });
  if (start.error) return { ok: false, error: start.error };
  if (start.data === "already_sent") return { ok: true, status: "already_sent", claimed: 0 };

  let claimed = 0;
  for (let round = 0; round < 1000; round++) {
    const { data, error } = await supabase.rpc("claim_campaign_emails", { p_campaign_id: campaignId, p_limit: 25 });
    if (error) return { ok: false, error };
    const rows = (data as Claim[] | null) ?? [];
    if (rows.length === 0) break;
    claimed += rows.length;
    for (const row of rows) {
      const finishError = await deliverAndFinish(supabase, row);
      if (finishError) return { ok: false, error: finishError };
    }
  }

  const { data: c } = await supabase.from("campaigns").select("status").eq("id", campaignId).maybeSingle();
  return { ok: true, status: (c?.status as string | undefined) ?? "sending", claimed };
}

export type InviteEmailResult = { ok: true; mode: string } | { ok: false; error: string };

/** One invite email through the same outbox and connector. */
export async function sendInviteEmail(supabase: SupabaseClient, inviteId: string, link: string): Promise<InviteEmailResult> {
  const { data, error } = await supabase.rpc("send_invite_email", { p_invite_id: inviteId, p_link: link });
  if (error) return { ok: false, error: error.message };
  const row = (data as Claim[] | null)?.[0];
  if (!row) return { ok: false, error: "The invite email was not queued." };
  let result: Delivery;
  try {
    result = await deliverEmail({ outboxId: row.outbox_id, mode: row.mode, testFail: row.test_fail });
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : "The email connector failed." };
  }
  const finish = await supabase.rpc("finish_email", {
    p_outbox_id: row.outbox_id,
    p_claim_token: row.claim_token,
    p_ok: result.ok,
    p_error: result.ok ? null : result.error,
  });
  if (finish.error) return { ok: false, error: finish.error.message };
  return result.ok ? { ok: true, mode: row.mode } : { ok: false, error: result.error };
}

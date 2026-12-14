"use server";
// Campaigns (F5). Every action checks access on the server first, then calls
// a database function that checks everything again (rule 6.2). Runs as the
// signed-in user, never the service_role key. Staff act for the customer that
// owns the campaign; the log marks it as staff.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { canEnter } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { type AddResult, addOutcome, campaignErrorMessage } from "@/lib/campaigns";
import { isUuid } from "@/lib/contacts";
import { runCampaignSend } from "@/lib/email-outbox";
import { dispatchStaffAlerts } from "@/lib/staff-alerts";
import { createClient } from "@/lib/supabase/server";

export type CampaignState = { error?: { title: string; text: string }; ok?: string } | null;

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function fail(title: string, text: string): CampaignState {
  return { error: { title, text } };
}

async function allowed(): Promise<boolean> {
  return canEnter(await getAccess(), "campaigns");
}

export async function createCampaign(_prev: CampaignState, form: FormData): Promise<CampaignState> {
  const access = await getAccess();
  if (!canEnter(access, "campaigns")) return fail("Not allowed", campaignErrorMessage("42501", undefined));
  const args: { p_name: string; p_company_id?: string } = { p_name: text(form, "name") };
  if (access.kind === "staff") {
    const customer = text(form, "customer");
    if (!isUuid(customer)) return fail("Pick a customer", campaignErrorMessage("22023", undefined));
    args.p_company_id = customer;
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_campaign", args);
  if (error) return fail("Not created", campaignErrorMessage(error.code, error.message));
  revalidatePath("/campaigns");
  // Created from search with people picked: go on to confirm adding them.
  const people = form.getAll("person").filter((p): p is string => typeof p === "string" && isUuid(p));
  if (people.length > 0) {
    const q = new URLSearchParams({ campaign: data as string });
    for (const p of people) q.append("person", p);
    if (args.p_company_id) q.set("customer", args.p_company_id);
    redirect(`/campaigns/add?${q}`);
  }
  redirect(`/campaigns/${data as string}`);
}

export async function saveCampaignEmail(_prev: CampaignState, form: FormData): Promise<CampaignState> {
  if (!(await allowed())) return fail("Not allowed", campaignErrorMessage("42501", undefined));
  const id = text(form, "campaign_id");
  if (!isUuid(id)) return fail("Not saved", "Campaign not found.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_campaign_email", {
    p_campaign_id: id,
    p_subject: text(form, "subject"),
    p_body: text(form, "body"),
  });
  if (error) return fail("Not saved", campaignErrorMessage(error.code, error.message));
  revalidatePath(`/campaigns/${id}`);
  return { ok: "Email saved." };
}

/**
 * Adds the confirmed people. `max_new_opens` is the number of records the
 * customer saw and confirmed; the database never uses more.
 */
export async function addToCampaign(_prev: CampaignState, form: FormData): Promise<CampaignState> {
  if (!(await allowed())) return fail("Not allowed", campaignErrorMessage("42501", undefined));
  const id = text(form, "campaign_id");
  if (!isUuid(id)) return fail("Not added", "Pick a campaign.");
  const people = form.getAll("person").filter((p): p is string => typeof p === "string" && isUuid(p));
  if (people.length === 0) return fail("Not added", "Pick at least one person.");
  const max = Number.parseInt(text(form, "max_new_opens"), 10);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_to_campaign", {
    p_campaign_id: id,
    p_person_ids: people,
    p_max_new_opens: Number.isFinite(max) ? max : 0,
  });
  if (error) return fail("Not added", campaignErrorMessage(error.code, error.message));
  const result = (data as AddResult[] | null)?.[0];
  if (!result) return fail("Not added", campaignErrorMessage(undefined, undefined));
  // At the cap the database saved one staff alert for the day: send it (test mode).
  if (result.status === "cap_reached") await dispatchStaffAlerts(supabase);
  const outcome = addOutcome(result);
  if (!outcome.ok) return fail(outcome.title, outcome.text);
  revalidatePath("/", "layout");
  redirect(`/campaigns/${id}?added=${result.added}&blocked=${result.blocked}&records=${result.new_opens}`);
}

export async function sendCampaign(_prev: CampaignState, form: FormData): Promise<CampaignState> {
  if (!(await allowed())) return fail("Not allowed", campaignErrorMessage("42501", undefined));
  const id = text(form, "campaign_id");
  if (!isUuid(id)) return fail("Not sent", "Campaign not found.");
  if (text(form, "confirm") !== "yes") return fail("Not sent", "Confirm that you want to send the campaign.");
  const failOne = text(form, "fail_one") === "on";

  const supabase = await createClient();
  const result = await runCampaignSend(supabase, id, failOne);
  revalidatePath(`/campaigns/${id}`);
  revalidatePath("/campaigns");
  if (!result.ok) return fail("Not sent", campaignErrorMessage(result.error.code, result.error.message));
  const outcome = result.status === "already_sent" ? "already_sent" : result.status === "sent" ? "sent" : "pending";
  redirect(`/campaigns/${id}?send=${outcome}`);
}

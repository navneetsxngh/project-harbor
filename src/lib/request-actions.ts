"use server";
// Done-for-you requests (F2). Every action checks access on the server first,
// then calls a database function that checks everything again (rule 6.2).
// Runs as the signed-in user, never the service_role key. A new request saves
// one staff alert, which goes out through the staff alert connector in test
// mode straight away; the screen never says it was delivered.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { canWorkRequests, canWriteRequests } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { isUuid } from "@/lib/contacts";
import { requestErrorMessage } from "@/lib/requests";
import { dispatchStaffAlerts } from "@/lib/staff-alerts";
import { createClient } from "@/lib/supabase/server";

export type RequestState = { error?: { title: string; text: string }; ok?: string; fields?: Record<string, string> } | null;

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function fail(title: string, text: string, fields?: Record<string, string>): RequestState {
  return { error: { title, text }, fields };
}

export async function createRequest(_prev: RequestState, form: FormData): Promise<RequestState> {
  const access = await getAccess();
  const fields = {
    role_title: text(form, "role_title"),
    location: text(form, "location"),
    headcount: text(form, "headcount"),
    notes: text(form, "notes"),
  };
  if (!canWriteRequests(access)) return fail("Not sent", requestErrorMessage("42501", undefined), fields);
  const headcount = Number(fields.headcount);
  const args: { p_role_title: string; p_location: string; p_headcount: number; p_notes: string; p_company_id?: string } = {
    p_role_title: fields.role_title,
    p_location: fields.location,
    p_headcount: Number.isInteger(headcount) ? headcount : 0,
    p_notes: fields.notes,
  };
  if (access.kind === "staff") {
    const customer = text(form, "customer");
    if (!isUuid(customer)) return fail("Pick a customer", "Staff send a request for a customer: pick one first.", fields);
    args.p_company_id = customer;
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_request", args);
  if (error) return fail("Not sent", requestErrorMessage(error.code, error.message), fields);

  // The staff alert for this request, through the connector (test mode).
  const alerts = await dispatchStaffAlerts(supabase);
  revalidatePath("/requests");
  redirect(`/requests/${data as string}?sent=1&alert=${alerts.error ? "saved" : alerts.sent > 0 ? "sent" : alerts.failed > 0 ? "failed" : "saved"}`);
}

async function staffOnly(): Promise<RequestState> {
  return canWorkRequests(await getAccess()) ? null : fail("Not allowed", "Only Harbor staff can do this.");
}

export async function assignToMe(_prev: RequestState, form: FormData): Promise<RequestState> {
  const refused = await staffOnly();
  if (refused) return refused;
  const id = text(form, "request_id");
  if (!isUuid(id)) return fail("Not taken", "Request not found.");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("assign_request_to_me", { p_request_id: id });
  if (error) return fail("Not taken", requestErrorMessage(error.code, error.message));
  revalidatePath("/requests");
  revalidatePath(`/requests/${id}`);
  return { ok: data === "already_yours" ? "This request is already yours." : "You took this request." };
}

export async function setRequestStatus(_prev: RequestState, form: FormData): Promise<RequestState> {
  const refused = await staffOnly();
  if (refused) return refused;
  const id = text(form, "request_id");
  if (!isUuid(id)) return fail("Not changed", "Request not found.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_request_status", { p_request_id: id, p_status: text(form, "status") });
  if (error) return fail("Not changed", requestErrorMessage(error.code, error.message));
  revalidatePath("/requests");
  revalidatePath(`/requests/${id}`);
  return { ok: "Status saved. The customer sees the change and your name." };
}

export async function postRequestMessage(_prev: RequestState, form: FormData): Promise<RequestState> {
  const access = await getAccess();
  const body = text(form, "body");
  if (!canWriteRequests(access)) return fail("Not sent", "Hiring managers can read requests but not write on them.");
  const id = text(form, "request_id");
  if (!isUuid(id)) return fail("Not sent", "Request not found.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("post_request_message", { p_request_id: id, p_body: body });
  if (error) return fail("Not sent", requestErrorMessage(error.code, error.message), { body });
  revalidatePath(`/requests/${id}`);
  return { ok: "Message added to the request." };
}

export async function addRequestNote(_prev: RequestState, form: FormData): Promise<RequestState> {
  const refused = await staffOnly();
  if (refused) return refused;
  const id = text(form, "request_id");
  const body = text(form, "body");
  if (!isUuid(id)) return fail("Not saved", "Request not found.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_request_note", { p_request_id: id, p_body: body });
  if (error) return fail("Not saved", requestErrorMessage(error.code, error.message), { body });
  revalidatePath(`/requests/${id}`);
  return { ok: "Internal note saved. Only Harbor staff can see it." };
}

/** Staff: send every saved staff alert through the connector (test mode). */
export async function sendSavedAlerts(_prev: RequestState, _form: FormData): Promise<RequestState> {
  const refused = await staffOnly();
  if (refused) return refused;
  const supabase = await createClient();
  const r = await dispatchStaffAlerts(supabase);
  revalidatePath("/requests");
  revalidatePath("/staff");
  if (r.error) return fail("Not sent", r.error);
  if (r.claimed === 0) return { ok: "No saved alerts were waiting." };
  return {
    ok: `${r.sent} ${r.sent === 1 ? "alert" : "alerts"} sent through the staff alert connector · test mode, not delivered.${r.failed ? ` ${r.failed} failed.` : ""}`,
  };
}

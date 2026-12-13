"use server";
// The plan (Owner) and charges (Staff admin). Each action checks the role on
// the server first, then calls a database function that checks everything
// again (rule 6.2). Runs as the signed-in user; never the service_role key.

import { revalidatePath } from "next/cache";
import { canChangePlan, canManageCharges } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { chargeErrorMessage, parseDollars } from "@/lib/charges";
import { isUuid } from "@/lib/contacts";
import { createClient } from "@/lib/supabase/server";

export type ChargeActionState = { error?: string; ok?: string } | null;

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.trim() : "";
}

function refresh() {
  revalidatePath("/usage");
  revalidatePath("/staff/charges");
  revalidatePath("/pay/[id]", "page");
  revalidatePath("/", "layout");
}

async function call(fn: string, args?: Record<string, unknown>): Promise<string | null> {
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn, args);
  if (!error) return null;
  // State refusals (P0001) carry a message written for people; others are mapped.
  return error.code === "P0001" ? error.message : chargeErrorMessage(error.code);
}

// ---------------------------------------------------------------------------
// The Owner
// ---------------------------------------------------------------------------
export async function startPlan(_prev: ChargeActionState, _form: FormData): Promise<ChargeActionState> {
  if (!canChangePlan(await getAccess())) return { error: "Only the Owner can start the plan." };
  const error = await call("start_plan");
  refresh();
  return error ? { error } : { ok: "Plan started. The charge is issued; the plan becomes active once it is paid." };
}

export async function cancelPlan(_prev: ChargeActionState, form: FormData): Promise<ChargeActionState> {
  if (!canChangePlan(await getAccess())) return { error: "Only the Owner can cancel the plan." };
  if (text(form, "confirm") !== "yes") return { error: "Confirm that you want to cancel the plan." };
  const error = await call("cancel_plan");
  refresh();
  return error ? { error } : { ok: "Plan cancelled." };
}

// ---------------------------------------------------------------------------
// Staff admin
// ---------------------------------------------------------------------------
export async function createCharge(_prev: ChargeActionState, form: FormData): Promise<ChargeActionState> {
  if (!canManageCharges(await getAccess())) return { error: "Only a Staff admin can create charges." };
  const company = text(form, "company_id");
  if (!isUuid(company)) return { error: "Pick a customer." };
  const description = text(form, "description");
  if (!description) return { error: "Describe the charge." };
  const cents = parseDollars(text(form, "amount"));
  if (cents === null) return { error: "Enter an amount in dollars, more than $0, like 120 or 4.50." };
  const error = await call("create_charge", { p_company_id: company, p_description: description, p_amount_cents: cents });
  refresh();
  return error ? { error } : { ok: "Draft saved. The customer cannot see it until you issue it." };
}

export async function changeCharge(_prev: ChargeActionState, form: FormData): Promise<ChargeActionState> {
  if (!canManageCharges(await getAccess())) return { error: "Only a Staff admin can change charges." };
  const id = text(form, "charge_id");
  if (!isUuid(id)) return { error: chargeErrorMessage("P0002") };
  const op = text(form, "op");
  let error: string | null;
  switch (op) {
    case "issue":
      error = await call("issue_charge", { p_charge_id: id });
      break;
    case "paid":
      error = await call("mark_charge_paid", { p_charge_id: id });
      break;
    case "void":
      error = await call("void_charge", { p_charge_id: id, p_reason: text(form, "reason") });
      break;
    default:
      return { error: "Unknown action." };
  }
  refresh();
  return error ? { error } : { ok: op === "issue" ? "Issued." : op === "paid" ? "Marked paid." : "Voided." };
}

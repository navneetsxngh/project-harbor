"use server";
// "Show contact" (F3). Runs as the signed-in user through public.open_contact,
// which checks the role, the plan, the daily cap and the person again, and is
// the only way to read contact details. Never uses the service_role key.

import { canOpenContacts } from "@/lib/auth/access";
import { getAccess } from "@/lib/auth/session";
import { type OpenResult, isUuid, openErrorMessage, openOutcome } from "@/lib/contacts";
import { dispatchStaffAlerts } from "@/lib/staff-alerts";
import { createClient } from "@/lib/supabase/server";

export type OpenState =
  | { ok: true; badge: string; email: string | null; directPhone: string | null; onDnc: boolean; newOpen: boolean }
  | { ok: false; tone: "warn" | "error"; title: string; text: string };

/**
 * Opens one person. Members always open for their own company. Staff pass the
 * customer they work for; the database refuses staff with no customer.
 */
export async function openContact(personId: unknown, customerId: unknown): Promise<OpenState> {
  const access = await getAccess();
  if (!canOpenContacts(access)) {
    return { ok: false, tone: "error", title: "Not opened", text: openErrorMessage("42501") };
  }
  if (!isUuid(personId)) {
    return { ok: false, tone: "error", title: "Not opened", text: openErrorMessage("P0002") };
  }

  const args: { p_person_id: string; p_company_id?: string } = { p_person_id: personId };
  if (access.kind === "staff") {
    if (!isUuid(customerId)) return { ok: false, tone: "error", title: "Pick a customer", text: openErrorMessage("22023") };
    args.p_company_id = customerId;
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("open_contact", args);
  if (error) return { ok: false, tone: "error", title: "Not opened", text: openErrorMessage(error.code) };

  const row = (data as OpenResult[] | null)?.[0];
  if (!row) return { ok: false, tone: "error", title: "Not opened", text: openErrorMessage(undefined) };

  // At the cap the database saved one staff alert for the day; send it
  // through the staff alert connector (test mode). The customer is not told.
  if (row.status === "cap_reached") await dispatchStaffAlerts(supabase);

  // no_plan and cap_reached are refusals the customer can act on, not errors.
  const outcome = openOutcome(row.status);
  if (!outcome.ok) return { ...outcome, tone: row.status === "no_plan" || row.status === "cap_reached" ? "warn" : "error" };
  return {
    ok: true,
    badge: outcome.badge,
    email: row.email,
    directPhone: row.direct_phone,
    onDnc: row.on_dnc,
    newOpen: row.new_open,
  };
}

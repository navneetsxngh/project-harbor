"use server";
// Server actions for the team, staff accounts and home pages.
// Each one checks access on the server first, then calls a database function
// that checks everything again (rule 6.2). Nothing here uses the service_role key.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { sendInviteEmail } from "@/lib/email-outbox";
import { createClient } from "@/lib/supabase/server";
import { type CompanyRole, type StaffRole, canEnter } from "./access";
import { inviteSignupLink } from "./messages";
import { getAccess } from "./session";

export type InviteState = { error?: string; email?: string; link?: string; emailResult?: string } | null;

/** The invite email goes through the email connector (test mode: nothing is sent). */
async function inviteEmailResult(supabase: Awaited<ReturnType<typeof createClient>>, inviteId: string, link: string): Promise<string> {
  const r = await sendInviteEmail(supabase, inviteId, link);
  return r.ok ? "Sent · test mode, not delivered" : `Failed: ${r.error}`;
}
export type ActionState = { error?: string; ok?: string } | null;

const COMPANY_ROLES: CompanyRole[] = ["admin", "recruiter", "hiring_manager"];
const STAFF_ROLES: StaffRole[] = ["staff_admin", "operator"];

async function origin(): Promise<string> {
  const h = await headers();
  const fromHeader = h.get("origin");
  if (fromHeader) return fromHeader;
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${h.get("host") ?? "127.0.0.1:3000"}`;
}

function text(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

// ---------------------------------------------------------------------------
// Team (Owner and Admin)
// ---------------------------------------------------------------------------
export async function inviteMember(_prev: InviteState, form: FormData): Promise<InviteState> {
  const access = await getAccess();
  if (!canEnter(access, "team")) return { error: "Only the Owner or an Admin can invite people." };

  const email = text(form, "email").toLowerCase();
  const role = text(form, "role") as CompanyRole;
  if (!COMPANY_ROLES.includes(role)) return { error: "Choose Admin, Recruiter or Hiring manager." };

  const supabase = await createClient();
  const { data: inviteId, error } = await supabase.rpc("create_invite", { p_email: email, p_role: role });
  if (error) return { error: error.message };

  const link = inviteSignupLink(await origin(), email);
  const emailResult = await inviteEmailResult(supabase, inviteId as string, link);
  revalidatePath("/team");
  return { email, link, emailResult };
}

export async function revokeInvite(_prev: ActionState, form: FormData): Promise<ActionState> {
  const access = await getAccess();
  if (!canEnter(access, "team") && !canEnter(access, "staff_accounts")) {
    return { error: "You cannot revoke invites." };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_invite", { p_invite_id: text(form, "invite_id") });
  if (error) return { error: error.message };
  revalidatePath("/team");
  revalidatePath("/staff/accounts");
  return { ok: "Invite revoked." };
}

export async function changeMemberRole(_prev: ActionState, form: FormData): Promise<ActionState> {
  const access = await getAccess();
  if (!canEnter(access, "team")) return { error: "Only the Owner or an Admin can change roles." };
  const role = text(form, "role") as CompanyRole;
  if (!COMPANY_ROLES.includes(role)) return { error: "Choose Admin, Recruiter or Hiring manager." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("change_member_role", { p_user_id: text(form, "user_id"), p_role: role });
  if (error) return { error: error.message };
  revalidatePath("/team");
  return { ok: "Role changed." };
}

// ---------------------------------------------------------------------------
// Staff accounts (Staff admin)
// ---------------------------------------------------------------------------
export async function inviteStaff(_prev: InviteState, form: FormData): Promise<InviteState> {
  const access = await getAccess();
  if (!canEnter(access, "staff_accounts")) return { error: "Only a Staff admin can invite staff." };

  const email = text(form, "email").toLowerCase();
  const role = text(form, "role") as StaffRole;
  if (!STAFF_ROLES.includes(role)) return { error: "Choose Staff admin or Operator." };

  const supabase = await createClient();
  const { data: inviteId, error } = await supabase.rpc("create_staff_invite", { p_email: email, p_role: role });
  if (error) return { error: error.message };

  const link = inviteSignupLink(await origin(), email);
  const emailResult = await inviteEmailResult(supabase, inviteId as string, link);
  revalidatePath("/staff/accounts");
  return { email, link, emailResult };
}

export async function changeStaffRole(_prev: ActionState, form: FormData): Promise<ActionState> {
  const access = await getAccess();
  if (!canEnter(access, "staff_accounts")) return { error: "Only a Staff admin can change staff roles." };
  const role = text(form, "role") as StaffRole;
  if (!STAFF_ROLES.includes(role)) return { error: "Choose Staff admin or Operator." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("change_staff_role", { p_user_id: text(form, "user_id"), p_role: role });
  if (error) return { error: error.message };
  revalidatePath("/staff/accounts");
  return { ok: "Role changed." };
}

// ---------------------------------------------------------------------------
// Home and session
// ---------------------------------------------------------------------------
export async function acceptInvite(_prev: ActionState, _form: FormData): Promise<ActionState> {
  const access = await getAccess();
  if (access.kind !== "no_access") return { error: "You already have access." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("accept_invite");
  if (error) return { error: error.message };
  if (data !== "joined") return { error: "There is no invite to accept for this email yet." };
  revalidatePath("/", "layout");
  redirect("/home");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/sign-in");
}

import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { type Access, type Area, canEnter } from "./access";

type MyAccess = {
  status: "signed_out" | "no_access" | "member" | "staff";
  role?: string;
  email?: string;
  full_name?: string | null;
  company_id?: string;
  company_name?: string;
  reason?: string;
  invite?: { id: string; company_name: string | null; role: string; staff: boolean } | null;
};

/**
 * The signed-in user's access, read on the server. Identity comes from the
 * verified session (getUser asks Supabase Auth), and the role from the
 * database (my_access reads the login token, not anything the browser sends).
 */
export async function getAccess(): Promise<Access> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return { kind: "signed_out" };
  const userId = data.user.id;

  const { data: raw, error: accessError } = await supabase.rpc("my_access");
  if (accessError) throw new Error(`Could not load your access: ${accessError.message}`);
  const a = raw as MyAccess;

  switch (a.status) {
    case "member":
      return {
        kind: "member",
        userId,
        email: a.email!,
        fullName: a.full_name ?? null,
        companyId: a.company_id!,
        companyName: a.company_name!,
        role: a.role as Extract<Access, { kind: "member" }>["role"],
      };
    case "staff":
      return { kind: "staff", userId, email: a.email!, fullName: a.full_name ?? null, role: a.role as "staff_admin" | "operator" };
    case "no_access":
      return {
        kind: "no_access",
        userId,
        email: a.email ?? data.user.email ?? "",
        reason: (a.reason ?? "ok") as Extract<Access, { kind: "no_access" }>["reason"],
        invite: a.invite
          ? { id: a.invite.id, companyName: a.invite.company_name, role: a.invite.role, staff: a.invite.staff }
          : null,
      };
    default:
      return { kind: "signed_out" };
  }
}

/**
 * For pages: sends signed-out visitors to sign-in, and tells the page whether
 * this user may see it. The page shows "not allowed" rather than its content.
 */
export async function requireSignedIn(area: Area): Promise<{ access: Exclude<Access, { kind: "signed_out" }>; allowed: boolean }> {
  const access = await getAccess();
  if (access.kind === "signed_out") redirect("/sign-in");
  return { access, allowed: canEnter(access, area) };
}

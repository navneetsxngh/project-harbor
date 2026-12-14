// Who the signed-in user is, and what the server lets them reach.
// The database checks every rule again; these decide what the server renders
// and which actions it will even try (rule 6.2: never rely on hidden buttons).

export type CompanyRole = "owner" | "admin" | "recruiter" | "hiring_manager";
export type StaffRole = "staff_admin" | "operator";

export type NoAccessReason = "free_domain" | "staff_domain" | "domain_taken" | "invalid_email" | "unconfirmed" | "ok";

export type PendingInvite = { id: string; companyName: string | null; role: string; staff: boolean };

export type Access =
  | { kind: "signed_out" }
  | { kind: "no_access"; userId: string; email: string; reason: NoAccessReason; invite: PendingInvite | null }
  | { kind: "member"; userId: string; email: string; fullName: string | null; companyId: string; companyName: string; role: CompanyRole }
  | { kind: "staff"; userId: string; email: string; fullName: string | null; role: StaffRole };

export type Area = "home" | "team" | "staff_accounts" | "search" | "usage" | "staff_charges" | "pay" | "campaigns" | "requests" | "jobs" | "staff_console" | "staff_settings";

export const COMPANY_ROLE_LABELS: Record<CompanyRole, string> = {
  owner: "Owner",
  admin: "Admin",
  recruiter: "Recruiter",
  hiring_manager: "Hiring manager",
};

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  staff_admin: "Staff admin",
  operator: "Operator",
};

export function roleLabel(role: string): string {
  return (COMPANY_ROLE_LABELS as Record<string, string>)[role] ?? (STAFF_ROLE_LABELS as Record<string, string>)[role] ?? role;
}

function isTeamManager(access: Access): boolean {
  return access.kind === "member" && (access.role === "owner" || access.role === "admin");
}

export function canEnter(access: Access, area: Area): boolean {
  switch (area) {
    case "home":
      return access.kind !== "signed_out";
    case "team":
      return isTeamManager(access);
    case "staff_accounts":
      return access.kind === "staff" && access.role === "staff_admin";
    case "search":
      // Hiring managers never search (section 3). The database refuses them too.
      return access.kind === "staff" || (access.kind === "member" && access.role !== "hiring_manager");
    case "usage":
      // Recruiters and Hiring managers never see usage (DECISIONS.md). Staff
      // see a customer's usage in the customer workspace (step 8).
      return isTeamManager(access);
    case "staff_charges":
      // Every staff member reads charges; only a Staff admin changes them.
      return access.kind === "staff";
    case "campaigns":
      // Owner, Admin, Recruiter and staff (for a customer). Never Hiring managers.
      return access.kind === "staff" || (access.kind === "member" && access.role !== "hiring_manager");
    case "requests":
      // Every company role sees its company's requests (Hiring managers only
      // view), and staff see every request. Row-level security decides which.
      return access.kind === "member" || access.kind === "staff";
    case "jobs":
      // Every company role sees its company's jobs (Hiring managers only
      // view), and staff see every job. Row-level security decides which.
      return access.kind === "member" || access.kind === "staff";
    case "staff_console":
      // The overview, the customer list and each customer's workspace.
      return access.kind === "staff";
    case "staff_settings":
      // The daily cap and connector modes. The database checks again.
      return access.kind === "staff" && access.role === "staff_admin";
    case "pay":
      // A payment page shows one charge: the Owner and Admins of its company
      // (row-level security limits which), and staff.
      return isTeamManager(access) || access.kind === "staff";
  }
}

/** Only the Owner starts or cancels the plan. public.start_plan and public.cancel_plan check again. */
export function canChangePlan(access: Access): boolean {
  return access.kind === "member" && access.role === "owner";
}

/** Only a Staff admin creates, issues, voids or marks charges paid. The database checks again. */
export function canManageCharges(access: Access): boolean {
  return access.kind === "staff" && access.role === "staff_admin";
}

/** Owner, Admin, Recruiter and staff (for a customer they pick). public.open_contact checks again. */
export function canOpenContacts(access: Access): boolean {
  return canEnter(access, "search");
}

/** Owner, Admin, Recruiter and staff send requests and messages. Hiring managers only view. The database checks again. */
export function canWriteRequests(access: Access): boolean {
  return access.kind === "staff" || (access.kind === "member" && access.role !== "hiring_manager");
}

/** Owner, Admin, Recruiter and staff (for a customer) create, edit, publish and close jobs. Hiring managers only view. The database checks again. */
export function canWriteJobs(access: Access): boolean {
  return access.kind === "staff" || (access.kind === "member" && access.role !== "hiring_manager");
}

/** Only staff take requests, move their status and write internal notes. The database checks again. */
export function canWorkRequests(access: Access): boolean {
  return access.kind === "staff";
}

/** Only a Staff admin changes the daily cap and connector modes. The database checks again. */
export function canChangeSettings(access: Access): boolean {
  return canEnter(access, "staff_settings");
}

/** Roles this user may give in an invite. Nobody is ever invited as Owner. */
export function invitableRoles(access: Access): CompanyRole[] {
  return isTeamManager(access) ? ["admin", "recruiter", "hiring_manager"] : [];
}

/** Owner and Admin change other members' roles, never their own and never the Owner's. */
export function canChangeRole(access: Access, target: { userId: string; role: CompanyRole }): boolean {
  if (!isTeamManager(access) || access.kind !== "member") return false;
  if (target.userId === access.userId) return false;
  return target.role !== "owner";
}

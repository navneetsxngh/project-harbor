import { Inbox, ScrollText } from "lucide-react";
import { ActivityLog } from "@/components/ActivityLog";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { InviteForm, RevokeForm, RoleForm } from "@/components/forms";
import { EmptyState, PageHead, Panel, RoleBadge } from "@/components/ui";
import { STAFF_ROLE_LABELS, type StaffRole } from "@/lib/auth/access";
import { changeStaffRole, inviteStaff, revokeInvite } from "@/lib/auth/actions";
import { requireSignedIn } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export default async function StaffAccountsPage() {
  const { access, allowed } = await requireSignedIn("staff_accounts");
  if (!allowed || access.kind !== "staff") {
    return (
      <AppShell access={access} current="/staff/accounts">
        <NotAllowed what="Only a Staff admin can manage staff accounts." />
      </AppShell>
    );
  }

  const supabase = await createClient();
  const [staff, invites, log] = await Promise.all([
    supabase.from("profiles").select("user_id, email, full_name, staff_role").not("staff_role", "is", null).order("created_at"),
    supabase.from("invites").select("id, email, staff_role").is("company_id", null).eq("status", "pending").order("created_at"),
    supabase
      .from("activity_log")
      .select("id, created_at, actor_name, action, details")
      .is("company_id", null)
      .like("action", "staff.%")
      .order("created_at", { ascending: false })
      .limit(15),
  ]);

  const staffDomain = access.email.split("@")[1];
  const roles = (Object.keys(STAFF_ROLE_LABELS) as StaffRole[]).map((r) => ({ value: r, label: STAFF_ROLE_LABELS[r] }));

  return (
    <AppShell access={access} current="/staff/accounts">
      <PageHead
        eyebrow={`Harbor staff · @${staffDomain}`}
        title="Staff accounts"
        lead="Only a Staff admin sees this page. Customers can never become staff."
      />

      <div className="columns-wide-narrow">
        <Panel title="Invite staff">
          <InviteForm
            action={inviteStaff}
            roles={roles}
            emailPlaceholder={`name@${staffDomain}`}
            emailHint={`Staff invites only work for @${staffDomain} addresses.`}
          />
        </Panel>

        <Panel title="Pending staff invites">
          {invites.data?.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Role</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {invites.data.map((i) => (
                    <tr key={i.id}>
                      <td className="mono">{i.email}</td>
                      <td>
                        <RoleBadge role={i.staff_role} />
                      </td>
                      <td>
                        <RevokeForm action={revokeInvite} inviteId={i.id} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={Inbox} title="No pending staff invites" />
          )}
        </Panel>
      </div>

      <Panel title="Staff">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Change role</th>
              </tr>
            </thead>
            <tbody>
              {(staff.data ?? []).map((s) => (
                <tr key={s.user_id}>
                  <td className="name">{s.full_name ?? "—"}</td>
                  <td className="mono" data-label="Email">
                    {s.email}
                  </td>
                  <td>
                    <RoleBadge role={s.staff_role} />
                  </td>
                  <td data-label="Change role">
                    {s.user_id === access.userId ? (
                      <span className="muted small">You · nobody changes their own role</span>
                    ) : (
                      <RoleForm
                        key={`${s.user_id}:${s.staff_role}`}
                        action={changeStaffRole}
                        userId={s.user_id}
                        current={s.staff_role}
                        roles={roles}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Recent staff activity">
        {log.data?.length ? <ActivityLog rows={log.data} /> : <EmptyState icon={ScrollText} title="Nothing logged yet" />}
      </Panel>
    </AppShell>
  );
}

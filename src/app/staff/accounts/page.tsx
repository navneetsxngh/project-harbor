import { AppShell, NotAllowed } from "@/components/AppShell";
import { InviteForm, RevokeForm, RoleForm } from "@/components/forms";
import { STAFF_ROLE_LABELS, type StaffRole, roleLabel } from "@/lib/auth/access";
import { changeStaffRole, inviteStaff, revokeInvite } from "@/lib/auth/actions";
import { requireSignedIn } from "@/lib/auth/session";
import { describeLog, formatWhen } from "@/lib/log-text";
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
      <div className="page-head">
        <p className="eyebrow">Harbor staff · @{staffDomain}</p>
        <h1>Staff accounts</h1>
      </div>

      <div className="grid-2">
        <section className="panel">
          <h2>Invite staff</h2>
          <InviteForm
            action={inviteStaff}
            roles={roles}
            emailPlaceholder={`name@${staffDomain}`}
            emailHint={`Staff invites only work for @${staffDomain} addresses.`}
          />
        </section>

        <section className="panel">
          <h2>Pending staff invites</h2>
          {invites.data?.length ? (
            <table className="table">
              <tbody>
                {invites.data.map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.email}</td>
                    <td>
                      <span className="role staff">{roleLabel(i.staff_role)}</span>
                    </td>
                    <td>
                      <RevokeForm action={revokeInvite} inviteId={i.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No pending staff invites.</p>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Staff</h2>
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
                <td>{s.full_name ?? "—"}</td>
                <td className="mono">{s.email}</td>
                <td>
                  <span className="role staff">{roleLabel(s.staff_role)}</span>
                </td>
                <td>
                  {s.user_id === access.userId ? (
                    <span className="muted">You</span>
                  ) : (
                    <RoleForm key={`${s.user_id}:${s.staff_role}`} action={changeStaffRole} userId={s.user_id} current={s.staff_role} roles={roles} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>Recent staff activity</h2>
        {log.data?.length ? (
          <ul className="list-plain log">
            {log.data.map((row) => (
              <li key={row.id}>
                <span className="muted">{formatWhen(row.created_at)}</span>
                <span>
                  {describeLog(row.action, row.details)}
                  <span className="muted"> · by {row.actor_name ?? "unknown"}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing logged yet.</p>
        )}
      </section>
    </AppShell>
  );
}

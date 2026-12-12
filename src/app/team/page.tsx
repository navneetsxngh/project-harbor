import { AppShell, NotAllowed } from "@/components/AppShell";
import { InviteForm, RevokeForm, RoleForm } from "@/components/forms";
import { type CompanyRole, COMPANY_ROLE_LABELS, canChangeRole, invitableRoles, roleLabel } from "@/lib/auth/access";
import { changeMemberRole, inviteMember, revokeInvite } from "@/lib/auth/actions";
import { requireSignedIn } from "@/lib/auth/session";
import { describeLog, formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

export default async function TeamPage() {
  const { access, allowed } = await requireSignedIn("team");
  if (!allowed || access.kind !== "member") {
    return (
      <AppShell access={access} current="/team">
        <NotAllowed what="Only the Owner or an Admin can manage the team." />
      </AppShell>
    );
  }

  // Row-level security limits every query here to this company.
  const supabase = await createClient();
  const [members, invites, log, company] = await Promise.all([
    supabase.from("profiles").select("user_id, email, full_name, company_role").eq("company_id", access.companyId).order("created_at"),
    supabase.from("invites").select("id, email, company_role, created_at").eq("company_id", access.companyId).eq("status", "pending").order("created_at"),
    supabase
      .from("activity_log")
      .select("id, created_at, actor_name, actor_is_staff, action, details")
      .eq("company_id", access.companyId)
      .order("created_at", { ascending: false })
      .limit(15),
    supabase.from("companies").select("domain").eq("id", access.companyId).single(),
  ]);

  const roleOptions = invitableRoles(access).map((r) => ({ value: r, label: COMPANY_ROLE_LABELS[r] }));
  const domain = company.data?.domain ?? "";

  return (
    <AppShell access={access} current="/team">
      <div className="page-head">
        <p className="eyebrow">{access.companyName} · @{domain}</p>
        <h1>Team</h1>
      </div>

      <div className="grid-2">
        <section className="panel">
          <h2>Invite a colleague</h2>
          <InviteForm
            action={inviteMember}
            roles={roleOptions}
            emailPlaceholder={`name@${domain}`}
            emailHint={`Only @${domain} addresses. They join with the role you choose here.`}
          />
        </section>

        <section className="panel">
          <h2>Pending invites</h2>
          {invites.data?.length ? (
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
                      <span className="role">{roleLabel(i.company_role)}</span>
                    </td>
                    <td>
                      <RevokeForm action={revokeInvite} inviteId={i.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No pending invites. Invite a colleague and they will show here until they join.</p>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Members</h2>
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
            {(members.data ?? []).map((m) => {
              const target = { userId: m.user_id as string, role: m.company_role as CompanyRole };
              return (
                <tr key={m.user_id} data-testid={`member-${m.email}`}>
                  <td>{m.full_name ?? "—"}</td>
                  <td className="mono">{m.email}</td>
                  <td>
                    <span className="role">{roleLabel(m.company_role)}</span>
                  </td>
                  <td>
                    {canChangeRole(access, target) ? (
                      <RoleForm key={`${target.userId}:${target.role}`} action={changeMemberRole} userId={target.userId} current={target.role} roles={roleOptions} />
                    ) : (
                      <span className="muted">{target.userId === access.userId ? "You" : "Owner's role is fixed"}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>Recent activity</h2>
        {log.data?.length ? (
          <ul className="list-plain log">
            {log.data.map((row) => (
              <li key={row.id}>
                <span className="muted">{formatWhen(row.created_at)}</span>
                <span>
                  {describeLog(row.action, row.details)}
                  <span className="muted">
                    {" "}
                    · by {row.actor_name ?? "unknown"}
                    {row.actor_is_staff ? " (Harbor staff)" : ""}
                  </span>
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

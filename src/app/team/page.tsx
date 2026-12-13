import { Inbox, ScrollText } from "lucide-react";
import { ActivityLog } from "@/components/ActivityLog";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { InviteForm, RevokeForm, RoleForm } from "@/components/forms";
import { EmptyState, PageHead, Panel, RoleBadge } from "@/components/ui";
import { type CompanyRole, COMPANY_ROLE_LABELS, canChangeRole, invitableRoles } from "@/lib/auth/access";
import { changeMemberRole, inviteMember, revokeInvite } from "@/lib/auth/actions";
import { requireSignedIn } from "@/lib/auth/session";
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
      <PageHead
        eyebrow={`${access.companyName} · @${domain}`}
        title="Team"
        lead={`Invite colleagues on ${domain} and choose their roles. Only the Owner and Admins see this page.`}
      />

      <div className="columns-wide-narrow">
        <Panel title="Invite a colleague">
          <InviteForm
            action={inviteMember}
            roles={roleOptions}
            emailPlaceholder={`name@${domain}`}
            emailHint={`Only @${domain} addresses. They join with the role you choose here.`}
          />
        </Panel>

        <Panel title="Pending invites">
          {invites.data?.length ? (
            <>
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
                          <RoleBadge role={i.company_role} />
                        </td>
                        <td>
                          <RevokeForm action={revokeInvite} inviteId={i.id} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint">Invites stay open until they are accepted or revoked.</p>
            </>
          ) : (
            <EmptyState icon={Inbox} title="No pending invites">
              Invite a colleague and they show here until they join.
            </EmptyState>
          )}
        </Panel>
      </div>

      <Panel title="Members">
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
              {(members.data ?? []).map((m) => {
                const target = { userId: m.user_id as string, role: m.company_role as CompanyRole };
                return (
                  <tr key={m.user_id} data-testid={`member-${m.email}`}>
                    <td className="name">{m.full_name ?? "—"}</td>
                    <td className="mono" data-label="Email">
                      {m.email}
                    </td>
                    <td>
                      <RoleBadge role={m.company_role} />
                    </td>
                    <td data-label="Change role">
                      {canChangeRole(access, target) ? (
                        <RoleForm
                          key={`${target.userId}:${target.role}`}
                          action={changeMemberRole}
                          userId={target.userId}
                          current={target.role}
                          roles={roleOptions}
                        />
                      ) : (
                        <span className="muted small">
                          {target.userId === access.userId ? "You · nobody changes their own role" : "The Owner's role is fixed"}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Recent activity">
        {log.data?.length ? <ActivityLog rows={log.data} /> : <EmptyState icon={ScrollText} title="Nothing logged yet" />}
      </Panel>
    </AppShell>
  );
}

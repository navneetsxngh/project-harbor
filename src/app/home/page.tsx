import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { AcceptInviteForm } from "@/components/forms";
import { type Access, roleLabel } from "@/lib/auth/access";
import { acceptInvite } from "@/lib/auth/actions";
import { noAccessMessage } from "@/lib/auth/messages";
import { requireSignedIn } from "@/lib/auth/session";

// What each role will do here. Only what exists today is a link; the rest is
// listed honestly as not built yet.
const LATER: Record<string, string[]> = {
  owner: ["Search people and open contacts", "Plan and billing", "Campaigns", "Done-for-you requests"],
  admin: ["Search people and open contacts", "Usage and charges", "Campaigns", "Done-for-you requests"],
  recruiter: ["Search people and open contacts", "Campaigns", "Done-for-you requests"],
  hiring_manager: ["Your company's requests and jobs"],
  staff_admin: ["Customer overview and workspaces", "Settings and the daily cap", "Request queue"],
  operator: ["Request queue", "Customer workspaces"],
};

export default async function HomePage() {
  const { access } = await requireSignedIn("home");
  return (
    <AppShell access={access} current="/home">
      {access.kind === "no_access" ? <NoAccessHome access={access} /> : <RoleHome access={access} />}
    </AppShell>
  );
}

function RoleHome({ access }: { access: Extract<Access, { kind: "member" | "staff" }> }) {
  const isMember = access.kind === "member";
  return (
    <>
      <div className="page-head">
        <p className="eyebrow">{isMember ? access.companyName : "Harbor staff"}</p>
        <h1>Hello, {access.fullName?.split(" ")[0] ?? access.email}</h1>
        <p className="muted">
          You are signed in as <span className="mono">{access.email}</span> with the role{" "}
          <span className={isMember ? "role" : "role staff"}>{roleLabel(access.role)}</span>
        </p>
      </div>

      <div className="grid-2">
        {isMember && (access.role === "owner" || access.role === "admin") && (
          <section className="panel">
            <h2>Your team</h2>
            <p className="muted">Invite colleagues on your company domain and choose their roles.</p>
            <div>
              <Link className="button" href="/team">
                Manage team
              </Link>
            </div>
          </section>
        )}
        {access.kind === "staff" && access.role === "staff_admin" && (
          <section className="panel">
            <h2>Staff accounts</h2>
            <p className="muted">Invite staff and change staff roles.</p>
            <div>
              <Link className="button" href="/staff/accounts">
                Manage staff
              </Link>
            </div>
          </section>
        )}
        {isMember && (access.role === "recruiter" || access.role === "hiring_manager") && (
          <section className="panel">
            <h2>Your company</h2>
            <p className="muted">
              {access.companyName}. Your Owner or an Admin manages the team and your role.
            </p>
          </section>
        )}
        {access.kind === "staff" && access.role === "operator" && (
          <section className="panel">
            <h2>Operator</h2>
            <p className="muted">You will work on customer requests, jobs and campaigns. A Staff admin manages staff accounts.</p>
          </section>
        )}
        <section className="later">
          <strong>Not built yet</strong>
          <ul>
            {LATER[access.role].map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function NoAccessHome({ access }: { access: Extract<Access, { kind: "no_access" }> }) {
  return (
    <>
      <div className="page-head">
        <p className="eyebrow">No company yet</p>
        <h1>You are signed in, but not part of a company</h1>
        <p className="muted">
          Signed in as <span className="mono">{access.email}</span>
        </p>
      </div>

      {access.invite ? (
        <section className="panel" data-testid="pending-invite">
          <h2>You have an invite</h2>
          <p>
            {access.invite.staff ? "Harbor staff" : access.invite.companyName} invited you as{" "}
            <span className={access.invite.staff ? "role staff" : "role"}>{roleLabel(access.invite.role)}</span>
          </p>
          <AcceptInviteForm action={acceptInvite} label="Accept invite and join" />
        </section>
      ) : (
        <section className="panel" data-testid="no-access-reason">
          <h2>Why</h2>
          <p>{noAccessMessage(access.reason)}</p>
          <p className="muted">Reload this page after you have been invited.</p>
        </section>
      )}
    </>
  );
}

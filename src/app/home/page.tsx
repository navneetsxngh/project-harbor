import { Gauge, Receipt, Search, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { AcceptInviteForm } from "@/components/forms";
import { Badge, Notice, PageHead, Panel, RoleBadge } from "@/components/ui";
import { type Access, canEnter, roleLabel } from "@/lib/auth/access";
import { acceptInvite } from "@/lib/auth/actions";
import { noAccessMessage } from "@/lib/auth/messages";
import { requireSignedIn } from "@/lib/auth/session";

// What each role will do here once it is built. Plain text, not links:
// these pages do not exist yet.
const LATER: Record<string, string[]> = {
  owner: ["Campaigns", "Done-for-you requests"],
  admin: ["Campaigns", "Done-for-you requests"],
  recruiter: ["Campaigns", "Done-for-you requests"],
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
  const first = access.fullName?.split(" ")[0] ?? access.email;
  return (
    <>
      <PageHead
        eyebrow={`${isMember ? access.companyName : "Harbor staff"} · ${roleLabel(access.role)}`}
        title={`Hello, ${first}`}
        lead={
          <>
            Signed in as <span className="mono">{access.email}</span>
          </>
        }
      />

      <div className="columns">
        {canEnter(access, "search") && (
          <Panel title="Search people">
            <p className="muted">Find people by job title, city and state, then press Show contact to see their email and direct number.</p>
            <div>
              <Link className="button" href="/search">
                <Search aria-hidden size={16} />
                Search people
              </Link>
            </div>
          </Panel>
        )}
        {canEnter(access, "usage") && (
          <Panel title="Usage and plan">
            <p className="muted">Records used this month, records left, extra charges so far, your plan and its charges.</p>
            <div>
              <Link className="button secondary" href="/usage">
                <Gauge aria-hidden size={16} />
                See usage and plan
              </Link>
            </div>
          </Panel>
        )}
        {isMember && (access.role === "owner" || access.role === "admin") && (
          <Panel title="Your team">
            <p className="muted">Invite colleagues on your company domain, choose their roles, and see what changed.</p>
            <div>
              <Link className="button secondary" href="/team">
                <Users aria-hidden size={16} />
                Manage team
              </Link>
            </div>
          </Panel>
        )}
        {canEnter(access, "staff_charges") && (
          <Panel title="Charges">
            <p className="muted">
              {access.kind === "staff" && access.role === "staff_admin"
                ? "Create, issue, void and mark customer charges paid."
                : "See every customer's charges. Only a Staff admin changes them."}
            </p>
            <div>
              <Link className="button secondary" href="/staff/charges">
                <Receipt aria-hidden size={16} />
                See charges
              </Link>
            </div>
          </Panel>
        )}
        {access.kind === "staff" && access.role === "staff_admin" && (
          <Panel title="Staff accounts">
            <p className="muted">Invite staff on the staff domain and change staff roles.</p>
            <div>
              <Link className="button" href="/staff/accounts">
                <ShieldCheck aria-hidden size={16} />
                Manage staff
              </Link>
            </div>
          </Panel>
        )}
        {isMember && (access.role === "recruiter" || access.role === "hiring_manager") && (
          <Panel title={access.companyName}>
            <p className="muted">Your Owner or an Admin manages the team and your role.</p>
          </Panel>
        )}
        {access.kind === "staff" && access.role === "operator" && (
          <Panel title="Operator">
            <p className="muted">You will work on customer requests, jobs and campaigns. A Staff admin manages staff accounts.</p>
          </Panel>
        )}
        <section className="later" aria-label="Not built yet">
          <Badge tone="neutral">Not built yet</Badge>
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
      <PageHead
        eyebrow="No company yet"
        title="You are signed in, but not part of a company"
        lead={
          <>
            Signed in as <span className="mono">{access.email}</span>
          </>
        }
      />

      {access.invite ? (
        <Panel title="You have an invite" data-testid="pending-invite">
          <p>
            {access.invite.staff ? "Harbor staff" : access.invite.companyName} invited you as{" "}
            <RoleBadge role={access.invite.role} />
          </p>
          <AcceptInviteForm action={acceptInvite} label="Accept invite and join" />
        </Panel>
      ) : (
        <Notice tone="warn" title="Why you have no company" data-testid="no-access-reason">
          <p>{noAccessMessage(access.reason)}</p>
          <p className="muted small">Reload this page after you have been invited.</p>
        </Notice>
      )}
    </>
  );
}

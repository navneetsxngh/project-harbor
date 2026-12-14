import { Briefcase, FileQuestion, Inbox, Megaphone, ScrollText, Search } from "lucide-react";
import Link from "next/link";
import { ActivityLog, type LogRow } from "@/components/ActivityLog";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CreateCampaignForm } from "@/components/campaign-forms";
import { JobForm } from "@/components/job-forms";
import { type ChargeRow, ChargesTable } from "@/components/ChargesTable";
import { NewRequestForm } from "@/components/request-forms";
import { Badge, EmptyState, Notice, PageHead, Panel, RoleBadge } from "@/components/ui";
import { canManageCharges } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { createCampaign } from "@/lib/campaign-actions";
import { createJob } from "@/lib/job-actions";
import { formatPay, type JobStatus, jobStatusBadge } from "@/lib/jobs";
import { campaignBadge, type CampaignStatus } from "@/lib/campaigns";
import { formatCents, isUuid } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { createRequest } from "@/lib/request-actions";
import { type RequestStatus, requestStatusBadge } from "@/lib/requests";
import { createClient } from "@/lib/supabase/server";

// One customer's workspace (F7): their requests, jobs, campaigns, usage, charges and
// activity, and the way in to work inside their account. Staff read all of it
// through row-level security and public.company_usage, which only lets staff
// name a customer. Everything staff do for the customer is logged on the
// customer as Harbor staff, with the staff member's name, and the customer's
// Owner and Admins see it.

type Company = { id: string; name: string; domain: string; plan_status: string; created_at: string };
type Usage = { used: number; included: number; records_left: number; extra_records: number; extra_charges_cents: number };

export default async function CustomerWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const { access, allowed } = await requireSignedIn("staff_console");
  if (!allowed) {
    return (
      <AppShell access={access} current="/staff/customers">
        <NotAllowed what="Only Harbor staff can open a customer's workspace." />
      </AppShell>
    );
  }
  const { id } = await params;
  const supabase = await createClient();
  const company = isUuid(id)
    ? ((await supabase.from("companies").select("id, name, domain, plan_status, created_at").eq("id", id).maybeSingle()).data as Company | null)
    : null;

  if (!company) {
    return (
      <AppShell access={access} current="/staff/customers">
        <PageHead eyebrow="Harbor staff · Customers" title="Customer" />
        <Panel>
          <EmptyState icon={FileQuestion} title="This customer does not exist" />
          <p>
            <Link href="/staff/customers">Back to customers</Link>
          </p>
        </Panel>
      </AppShell>
    );
  }

  const [members, requests, campaigns, usage, charges, log, jobs] = await Promise.all([
    supabase.from("profiles").select("user_id, full_name, email, company_role").eq("company_id", company.id).order("created_at"),
    supabase.from("requests").select("id, role_title, location, headcount, status, assigned_name, updated_at").eq("company_id", company.id).order("updated_at", { ascending: false }).limit(20),
    supabase.from("campaigns").select("id, name, status, created_at, recipients:campaign_recipients(count)").eq("company_id", company.id).order("created_at", { ascending: false }).limit(20),
    supabase.rpc("company_usage", { p_company_id: company.id }),
    supabase.from("charges").select("*").eq("company_id", company.id).order("created_at", { ascending: false }).limit(20),
    supabase
      .from("activity_log")
      .select("id, created_at, actor_name, actor_is_staff, action, details, customer_visible")
      .eq("company_id", company.id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("jobs").select("id, title, location, pay_min, pay_max, status").eq("company_id", company.id).order("updated_at", { ascending: false }).limit(20),
  ]);
  const u = (usage.data as Usage[] | null)?.[0];
  const reqRows = (requests.data ?? []) as { id: string; role_title: string; location: string; headcount: number; status: RequestStatus; assigned_name: string | null; updated_at: string }[];
  const campRows = (campaigns.data ?? []) as unknown as { id: string; name: string; status: CampaignStatus; created_at: string; recipients: { count: number }[] }[];
  const chargeRows = (charges.data ?? []) as ChargeRow[];
  const jobRows = (jobs.data ?? []) as { id: string; title: string; location: string; pay_min: number; pay_max: number; status: JobStatus }[];

  return (
    <AppShell access={access} current="/staff/customers">
      <PageHead
        eyebrow={`Harbor staff · Customer workspace`}
        title={company.name}
        lead={
          <>
            <span className="mono">{company.domain}</span> · joined {formatWhen(company.created_at)}
          </>
        }
        aside={
          company.plan_status === "active" ? (
            <Badge tone="success">Plan active</Badge>
          ) : company.plan_status === "pending" ? (
            <Badge tone="warn">Waiting for payment</Badge>
          ) : (
            <Badge tone="neutral">No plan</Badge>
          )
        }
      />

      <Notice tone="warn" title="You are working inside this customer's account" data-testid="workspace-notice">
        <p>Everything you do here is logged on {company.name}&apos;s account as Harbor staff, with your name, and their Owner and Admins see it.</p>
      </Notice>

      <section className="stats" aria-label="Usage this month" data-testid="workspace-usage">
        <div className="stat">
          <span className="stat-label">Records used this month</span>
          <span className="stat-value mono" data-testid="workspace-used">
            {u?.used ?? "—"}
          </span>
          <span className="stat-note">of {u?.included ?? "—"} included</span>
        </div>
        <div className="stat">
          <span className="stat-label">Records left</span>
          <span className="stat-value mono">{u?.records_left ?? "—"}</span>
          <span className="stat-note">this month, US Central time</span>
        </div>
        <div className="stat">
          <span className="stat-label">Extra charges so far</span>
          <span className="stat-value mono">{u ? formatCents(u.extra_charges_cents) : "—"}</span>
          <span className="stat-note">{u?.extra_records ?? 0} extra records</span>
        </div>
      </section>

      <div className="columns">
        <Panel title="Search for them">
          <p className="muted small">Opens count toward their records and the daily cap.</p>
          <div>
            <Link className="button secondary" href={`/search?customer=${company.id}`}>
              <Search aria-hidden size={16} />
              Search people for {company.name}
            </Link>
          </div>
        </Panel>
        <Panel title="Send a request for them">
          <NewRequestForm action={createRequest} customer={company.id} />
        </Panel>
        <Panel title="Start a campaign for them">
          <CreateCampaignForm action={createCampaign} customer={company.id} />
        </Panel>
      </div>

      <div className="columns-wide-narrow">
        <Panel title="Jobs" aside={<Link href="/jobs">All jobs</Link>} data-testid="workspace-jobs">
          {jobRows.length === 0 ? (
            <EmptyState icon={Briefcase} title="No jobs" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Pay</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {jobRows.map((j) => {
                    const b = jobStatusBadge(j.status);
                    return (
                      <tr key={j.id}>
                        <td className="name">
                          <Link href={`/jobs/${j.id}`}>{j.title}</Link>
                          <br />
                          <span className="muted small">{j.location}</span>
                        </td>
                        <td className="mono" data-label="Pay">
                          {formatPay(j.pay_min, j.pay_max)}
                        </td>
                        <td data-label="Status">
                          <Badge tone={b.tone} icon={b.icon}>
                            {b.label}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel title="Create a job for them">
          <JobForm action={createJob} customer={company.id} />
        </Panel>
      </div>

      <div className="columns-wide-narrow">
        <Panel title="Requests" data-testid="workspace-requests">
          {reqRows.length === 0 ? (
            <EmptyState icon={Inbox} title="No requests" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Harbor staff</th>
                  </tr>
                </thead>
                <tbody>
                  {reqRows.map((r) => {
                    const b = requestStatusBadge(r.status);
                    return (
                      <tr key={r.id}>
                        <td className="name">
                          <Link href={`/requests/${r.id}`}>
                            {r.headcount} × {r.role_title}
                          </Link>
                          <br />
                          <span className="muted small">{r.location}</span>
                        </td>
                        <td data-label="Status">
                          <Badge tone={b.tone} icon={b.icon}>
                            {b.label}
                          </Badge>
                        </td>
                        <td data-label="Harbor staff">{r.assigned_name ?? <span className="muted">Not taken yet</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Campaigns" data-testid="workspace-campaigns">
          {campRows.length === 0 ? (
            <EmptyState icon={Megaphone} title="No campaigns" />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>People</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {campRows.map((c) => {
                    const b = campaignBadge(c.status);
                    return (
                      <tr key={c.id}>
                        <td className="name">
                          <Link href={`/campaigns/${c.id}`}>{c.name}</Link>
                        </td>
                        <td className="mono" data-label="People">
                          {c.recipients?.[0]?.count ?? 0}
                        </td>
                        <td data-label="Status">
                          <Badge tone={b.tone}>{b.label}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Charges" aside={<Link href="/staff/charges">All charges</Link>} data-testid="workspace-charges">
        {chargeRows.length === 0 ? (
          <EmptyState icon={ScrollText} title="No charges" />
        ) : (
          <ChargesTable rows={chargeRows} manage={canManageCharges(access)} />
        )}
        <p className="muted small">Drafts are listed here for staff only. The customer sees a charge once it is issued.</p>
      </Panel>

      <div className="columns-wide-narrow">
        <Panel title="Activity" data-testid="workspace-activity">
          {log.data?.length ? (
            <ActivityLog rows={log.data as LogRow[]} />
          ) : (
            <EmptyState icon={ScrollText} title="Nothing logged yet" />
          )}
          <p className="muted small">Rows marked Staff only are never shown to the customer.</p>
        </Panel>
        <div className="stack">
          <Panel title="People">
            <ul className="list-plain" data-testid="workspace-members">
              {(members.data ?? []).map((m) => (
                <li key={m.user_id} className="member-line">
                  <span className="name">{m.full_name ?? m.email}</span> <span className="muted small mono">{m.email}</span>{" "}
                  {m.company_role && <RoleBadge role={m.company_role} />}
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </AppShell>
  );
}

import { Building2, Inbox } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { StaffAlerts } from "@/components/StaffAlerts";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { formatWhen } from "@/lib/log-text";
import { capSummary } from "@/lib/staff-console";
import { createClient } from "@/lib/supabase/server";

// Staff overview (F7): open requests, new customers and records opened today
// against the daily cap. The numbers come from public.staff_overview, which
// refuses anyone who is not staff; the cap is read from settings.

type Overview = {
  open_requests: number;
  unassigned_requests: number;
  new_customers: number;
  opened_today: number;
  daily_cap: number;
  saved_alerts: number;
};

export default async function StaffOverviewPage() {
  const { access, allowed } = await requireSignedIn("staff_console");
  if (!allowed) {
    return (
      <AppShell access={access} current="/staff">
        <NotAllowed what="Only Harbor staff can see the staff console." />
      </AppShell>
    );
  }
  const supabase = await createClient();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const [overview, newest] = await Promise.all([
    supabase.rpc("staff_overview"),
    supabase.from("companies").select("id, name, plan_status, created_at").gte("created_at", weekAgo).order("created_at", { ascending: false }).limit(6),
  ]);
  const o = (overview.data as Overview[] | null)?.[0];
  if (!o) {
    return (
      <AppShell access={access} current="/staff">
        <PageHead eyebrow="Harbor staff" title="Overview" />
        <Notice tone="error" title="The overview did not load" role="alert">
          <p>Reload the page to try again.</p>
        </Notice>
      </AppShell>
    );
  }
  const cap = capSummary(o.opened_today, o.daily_cap);
  const newCustomers = (newest.data ?? []) as { id: string; name: string; plan_status: string; created_at: string }[];

  return (
    <AppShell access={access} current="/staff">
      <PageHead eyebrow="Harbor staff" title="Overview" lead="Every customer together, right now. Days follow US Central time." />

      <section className="stats" aria-label="Overview" data-testid="overview">
        <Link className="stat stat-link" href="/requests?status=open">
          <span className="stat-label">Open requests</span>
          <span className="stat-value mono" data-testid="overview-open-requests">
            {o.open_requests}
          </span>
          <span className="stat-note">{o.unassigned_requests} not taken yet</span>
        </Link>
        <Link className="stat stat-link" href="/staff/customers">
          <span className="stat-label">New customers</span>
          <span className="stat-value mono" data-testid="overview-new-customers">
            {o.new_customers}
          </span>
          <span className="stat-note">signed up in the last 7 days</span>
        </Link>
        <div className="stat" data-testid="overview-cap">
          <span className="stat-label">Records opened today</span>
          <span className="stat-value mono">
            <span data-testid="overview-opened-today">{o.opened_today}</span>
            <span className="stat-of"> / {o.daily_cap}</span>
          </span>
          <span className="meter-bar meter-bar-light" aria-hidden>
            <span style={{ width: `${cap.pct}%` }} />
          </span>
          <span className="stat-note" data-testid="overview-cap-text">
            {cap.text}
          </span>
        </div>
      </section>

      {cap.reached && (
        <Notice tone="warn" title="Daily cap reached" data-testid="overview-cap-reached">
          <p>New contacts cannot be opened by any customer until midnight US Central time. Reopening stays free.</p>
        </Notice>
      )}

      <div className="columns">
        <Panel title="New customers" aside={<Link href="/staff/customers">All customers</Link>}>
          {newCustomers.length === 0 ? (
            <EmptyState icon={Building2} title="No new customers this week" />
          ) : (
            <ul className="list-plain log" data-testid="new-customers">
              {newCustomers.map((c) => (
                <li key={c.id}>
                  <time dateTime={c.created_at}>{formatWhen(c.created_at)}</time>
                  <span>
                    <Link href={`/staff/customers/${c.id}`}>{c.name}</Link>{" "}
                    <Badge tone={c.plan_status === "active" ? "success" : "neutral"}>{c.plan_status === "active" ? "Plan active" : "No active plan"}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <StaffAlerts limit={6} />
        <Panel title="Request queue">
          <p className="muted">
            {o.open_requests} open, {o.unassigned_requests} not taken yet.
          </p>
          <div>
            <Link className="button secondary" href="/requests?status=unassigned">
              <Inbox aria-hidden size={16} />
              Open the queue
            </Link>
          </div>
        </Panel>
      </div>
    </AppShell>
  );
}

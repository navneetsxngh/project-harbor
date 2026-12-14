import { Building2 } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { Badge, EmptyState, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// Every customer (F7). Staff read every company through row-level security;
// customers never reach this page (checked on the server).

type Row = {
  id: string;
  name: string;
  domain: string;
  plan_status: string;
  created_at: string;
  members: { count: number }[];
  open_requests: { count: number }[];
};

function planBadge(s: string) {
  return s === "active" ? (
    <Badge tone="success">Plan active</Badge>
  ) : s === "pending" ? (
    <Badge tone="warn">Waiting for payment</Badge>
  ) : (
    <Badge tone="neutral">No plan</Badge>
  );
}

export default async function StaffCustomersPage() {
  const { access, allowed } = await requireSignedIn("staff_console");
  if (!allowed) {
    return (
      <AppShell access={access} current="/staff/customers">
        <NotAllowed what="Only Harbor staff can see every customer." />
      </AppShell>
    );
  }
  const supabase = await createClient();
  const { data } = await supabase
    .from("companies")
    .select("id, name, domain, plan_status, created_at, members:profiles(count), open_requests:requests(count)")
    .neq("open_requests.status", "done")
    .order("name");
  const rows = (data ?? []) as unknown as Row[];

  return (
    <AppShell access={access} current="/staff/customers">
      <PageHead eyebrow="Harbor staff" title="Customers" lead={`${rows.length} ${rows.length === 1 ? "customer" : "customers"}. Open one to see and work inside their account.`} />
      <Panel>
        {rows.length === 0 ? (
          <EmptyState icon={Building2} title="No customers yet" />
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="customers">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Plan</th>
                  <th>People</th>
                  <th>Open requests</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} data-testid="customer-row">
                    <td className="name">
                      <Link href={`/staff/customers/${c.id}`}>{c.name}</Link>
                      <br />
                      <span className="muted small mono">{c.domain}</span>
                    </td>
                    <td data-label="Plan">{planBadge(c.plan_status)}</td>
                    <td className="mono" data-label="People">
                      {c.members?.[0]?.count ?? 0}
                    </td>
                    <td className="mono" data-label="Open requests">
                      {c.open_requests?.[0]?.count ?? 0}
                    </td>
                    <td data-label="Joined">{formatWhen(c.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </AppShell>
  );
}

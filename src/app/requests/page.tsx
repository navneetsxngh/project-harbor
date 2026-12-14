import { Inbox } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { AssignForm, NewRequestForm } from "@/components/request-forms";
import { StaffAlerts } from "@/components/StaffAlerts";
import { Badge, EmptyState, PageHead, Panel } from "@/components/ui";
import { canWorkRequests, canWriteRequests } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { formatWhen } from "@/lib/log-text";
import { assignToMe, createRequest } from "@/lib/request-actions";
import { type RequestStatus, requestStatusBadge, STATUS_LABELS } from "@/lib/requests";
import { createClient } from "@/lib/supabase/server";

// Done-for-you requests (F2). Customers see their company's requests (Hiring
// managers only view) and send new ones. Staff see the queue of every
// customer's requests and take them. Row-level security decides what is read.

type Row = {
  id: string;
  role_title: string;
  location: string;
  headcount: number;
  status: RequestStatus;
  assigned_to: string | null;
  assigned_name: string | null;
  created_at: string;
  updated_at: string;
  company: { name: string } | null;
};

const FILTERS: { key: string; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "unassigned", label: "Not taken" },
  { key: "mine", label: "Mine" },
  { key: "new", label: STATUS_LABELS.new },
  { key: "in_progress", label: STATUS_LABELS.in_progress },
  { key: "waiting_on_customer", label: STATUS_LABELS.waiting_on_customer },
  { key: "done", label: STATUS_LABELS.done },
  { key: "all", label: "All" },
];

export default async function RequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { access, allowed } = await requireSignedIn("requests");
  if (!allowed) {
    return (
      <AppShell access={access} current="/requests">
        <NotAllowed what="Join a company to see its requests." />
      </AppShell>
    );
  }
  const staff = canWorkRequests(access);
  const sp = await searchParams;
  const filterKey = typeof sp.status === "string" && FILTERS.some((f) => f.key === sp.status) ? sp.status : staff ? "open" : "all";

  const supabase = await createClient();
  let query = supabase
    .from("requests")
    .select("id, role_title, location, headcount, status, assigned_to, assigned_name, created_at, updated_at, company:companies(name)")
    // Staff work the open queue oldest first; everything else is newest first.
    .order(staff ? "created_at" : "updated_at", { ascending: staff && (filterKey === "open" || filterKey === "unassigned") })
    .limit(200);
  if (filterKey === "open") query = query.neq("status", "done");
  else if (filterKey === "unassigned") query = query.is("assigned_to", null).neq("status", "done");
  else if (filterKey === "mine") query = query.eq("assigned_to", access.kind === "staff" ? access.userId : "");
  else if (filterKey !== "all") query = query.eq("status", filterKey);
  const [{ data }, customers] = await Promise.all([
    query,
    staff ? supabase.from("companies").select("id, name").order("name") : Promise.resolve({ data: null }),
  ]);
  const rows = (data ?? []) as unknown as Row[];

  const list = (
    <Panel title={staff ? "Request queue" : "Your company's requests"} data-testid="requests-panel">
      {staff && (
        <nav className="filters" aria-label="Filter requests">
          {FILTERS.map((f) => (
            <Link key={f.key} href={`/requests?status=${f.key}`} aria-current={f.key === filterKey ? "page" : undefined}>
              {f.label}
            </Link>
          ))}
        </nav>
      )}
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table className="table" data-testid="requests">
            <thead>
              <tr>
                <th>Role</th>
                {staff && <th>Customer</th>}
                <th>How many</th>
                <th>Status</th>
                <th>Harbor staff</th>
                {staff && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const b = requestStatusBadge(r.status);
                return (
                  <tr key={r.id} data-testid="request-row">
                    <td className="name">
                      <Link href={`/requests/${r.id}`}>{r.role_title}</Link>
                      <br />
                      <span className="muted small">
                        {r.location} · {formatWhen(staff ? r.created_at : r.updated_at)}
                      </span>
                    </td>
                    {staff && <td data-label="Customer">{r.company?.name}</td>}
                    <td className="mono" data-label="How many">
                      {r.headcount}
                    </td>
                    <td data-label="Status">
                      <Badge tone={b.tone} icon={b.icon}>
                        {b.label}
                      </Badge>
                    </td>
                    <td data-label="Harbor staff">{r.assigned_name ?? <span className="muted">Not taken yet</span>}</td>
                    {staff && (
                      <td className="action-cell">
                        {!r.assigned_to && r.status !== "done" ? <AssignForm action={assignToMe} requestId={r.id} small /> : null}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={Inbox} title={staff ? "Nothing here" : "No requests yet"}>
          {staff
            ? "No request matches this filter."
            : canWriteRequests(access)
              ? "Send one and Harbor staff will find the people for you."
              : "When someone in your company sends a request, it shows here."}
        </EmptyState>
      )}
    </Panel>
  );

  return (
    <AppShell access={access} current="/requests">
      <PageHead
        eyebrow={staff ? "Harbor staff · Requests" : `${access.kind === "member" ? access.companyName : ""} · Requests`}
        title={staff ? "Request queue" : "Done-for-you requests"}
        lead={
          staff
            ? "Every customer's requests. Take one, then move it to In progress, Waiting on customer and Done. The customer sees each change and your name."
            : "Tell us who to hire and Harbor staff do the search and outreach for you. You see every step here."
        }
      />
      {staff ? (
        <div className="stack">
          {list}
          <div className="columns">
            <StaffAlerts />
            <Panel title="Send a request for a customer">
              <NewRequestForm action={createRequest} customers={(customers.data ?? []) as { id: string; name: string }[]} />
            </Panel>
          </div>
        </div>
      ) : canWriteRequests(access) ? (
        <div className="columns-wide-narrow">
          {list}
          <Panel title="New request">
            <NewRequestForm action={createRequest} />
          </Panel>
        </div>
      ) : (
        <>
          {list}
          <p className="muted small" data-testid="view-only">
            Hiring managers can read requests. To send one or write on it, ask your Owner, an Admin or a Recruiter.
          </p>
        </>
      )}
    </AppShell>
  );
}

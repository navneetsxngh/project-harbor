import { FileQuestion, Lock } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { AssignForm, MessageForm, NoteForm, StatusForm } from "@/components/request-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { canWorkRequests, canWriteRequests } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { isUuid } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { addRequestNote, assignToMe, postRequestMessage, setRequestStatus } from "@/lib/request-actions";
import { nextStatuses, type RequestStatus, requestStatusBadge, type UpdateKind, updateText } from "@/lib/requests";
import { createClient } from "@/lib/supabase/server";

// One request (F2): what was asked, who at Harbor took it, and every step,
// for both sides. Row-level security decides what can be read. Internal notes
// come from a staff-only table: for customers that read returns nothing, and
// it is not even asked for.

type Req = {
  id: string;
  company_id: string;
  role_title: string;
  location: string;
  headcount: number;
  notes: string;
  status: RequestStatus;
  assigned_to: string | null;
  assigned_name: string | null;
  created_by_name: string | null;
  created_by_staff: boolean;
  created_at: string;
  company: { name: string } | null;
};

type Update = {
  id: string;
  kind: UpdateKind;
  from_status: RequestStatus | null;
  to_status: RequestStatus | null;
  body: string | null;
  actor_name: string | null;
  actor_is_staff: boolean;
  created_at: string;
};

type Note = { id: string; body: string; author_name: string | null; created_at: string };

type Item = { at: string; key: string; node: ReactNode };

export default async function RequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { access, allowed } = await requireSignedIn("requests");
  if (!allowed) {
    return (
      <AppShell access={access} current="/requests">
        <NotAllowed what="Join a company to see its requests." />
      </AppShell>
    );
  }
  const { id } = await params;
  const sp = await searchParams;
  const staff = canWorkRequests(access);
  const supabase = await createClient();

  let req: Req | null = null;
  let updates: Update[] = [];
  let notes: Note[] = [];
  if (isUuid(id)) {
    const [r, u, n] = await Promise.all([
      supabase
        .from("requests")
        .select("id, company_id, role_title, location, headcount, notes, status, assigned_to, assigned_name, created_by_name, created_by_staff, created_at, company:companies(name)")
        .eq("id", id)
        .maybeSingle(),
      supabase.from("request_updates").select("id, kind, from_status, to_status, body, actor_name, actor_is_staff, created_at").eq("request_id", id).order("created_at"),
      staff
        ? supabase.from("request_internal_notes").select("id, body, author_name, created_at").eq("request_id", id).order("created_at")
        : Promise.resolve({ data: [] }),
    ]);
    req = (r.data as unknown as Req | null) ?? null;
    updates = (u.data ?? []) as Update[];
    notes = (n.data ?? []) as Note[];
  }

  if (!req) {
    return (
      <AppShell access={access} current="/requests">
        <PageHead eyebrow="Requests" title="Request" />
        <Panel>
          <EmptyState icon={FileQuestion} title="This request is not available">
            It does not exist, or it belongs to another company.
          </EmptyState>
          <p>
            <Link href="/requests">Back to requests</Link>
          </p>
        </Panel>
      </AppShell>
    );
  }

  const badge = requestStatusBadge(req.status);
  const mine = access.kind === "staff" && req.assigned_to === access.userId;
  const canMove = staff && req.status !== "done" && req.assigned_to !== null && (mine || (access.kind === "staff" && access.role === "staff_admin"));

  const items: Item[] = [
    ...updates.map((u) => ({
      at: u.created_at,
      key: `u-${u.id}`,
      node: (
        <li key={`u-${u.id}`} className={u.kind === "message" ? (u.actor_is_staff ? "msg msg-staff" : "msg") : "event"} data-testid={`update-${u.kind}`}>
          <div className="msg-head">
            <span className="name">{u.actor_name ?? "unknown"}</span>
            {u.actor_is_staff && <Badge tone="ink">Harbor staff</Badge>}
            <time dateTime={u.created_at}>{formatWhen(u.created_at)}</time>
          </div>
          {u.kind === "message" ? <p className="msg-body">{u.body}</p> : <p className="event-text">{updateText(u)}</p>}
        </li>
      ),
    })),
    ...notes.map((n) => ({
      at: n.created_at,
      key: `n-${n.id}`,
      node: (
        <li key={`n-${n.id}`} className="msg msg-note" data-testid="internal-note">
          <div className="msg-head">
            <Badge tone="warn" icon={Lock}>
              Internal note · staff only
            </Badge>
            <span className="name">{n.author_name ?? "unknown"}</span>
            <time dateTime={n.created_at}>{formatWhen(n.created_at)}</time>
          </div>
          <p className="msg-body">{n.body}</p>
        </li>
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const alert = typeof sp.alert === "string" ? sp.alert : "";

  return (
    <AppShell access={access} current="/requests">
      <PageHead
        eyebrow={`${req.company?.name ?? ""} · Request`}
        title={`${req.headcount} × ${req.role_title}`}
        lead={`${req.location} · Sent ${formatWhen(req.created_at)} (US Central time) by ${req.created_by_name ?? "unknown"}${req.created_by_staff ? " (Harbor staff)" : ""}`}
        aside={
          <Badge tone={badge.tone} icon={badge.icon}>
            <span data-testid="request-status-badge">{badge.label}</span>
          </Badge>
        }
      />

      {sp.sent !== undefined && (
        <>
          <Notice tone="success" role="status" data-testid="request-sent">
            <p>Request sent. It is in the Harbor staff queue.</p>
          </Notice>
          {alert ? (
            <Notice tone="test" title="Test mode" data-testid="request-alert-notice">
              <p>
                {alert === "sent"
                  ? "Staff alert through the staff alert connector: Sent · test mode, not delivered. Staff see the request in their queue."
                  : "The staff alert is saved, not sent yet. Staff see the request in their queue."}
              </p>
            </Notice>
          ) : null}
        </>
      )}

      <div className="columns-wide-narrow">
        <div className="stack">
          <Panel title="What happened" data-testid="request-timeline">
            <ul className="list-plain timeline">{items.map((i) => i.node)}</ul>
          </Panel>
          {canWriteRequests(access) ? (
            <Panel title="Write a message">
              <MessageForm action={postRequestMessage} requestId={req.id} staff={staff} />
            </Panel>
          ) : (
            <p className="muted small" data-testid="view-only">
              Hiring managers can read requests. To write on it, ask your Owner, an Admin or a Recruiter.
            </p>
          )}
        </div>

        <div className="stack">
          <Panel title="Request">
            <dl className="facts">
              <dt>Role to hire</dt>
              <dd>{req.role_title}</dd>
              <dt>Location</dt>
              <dd>{req.location}</dd>
              <dt>How many people</dt>
              <dd className="mono">{req.headcount}</dd>
              <dt>Notes</dt>
              <dd>{req.notes || <span className="muted">None</span>}</dd>
              <dt>Harbor staff</dt>
              <dd data-testid="request-assignee">{req.assigned_name ?? <span className="muted">Not taken yet</span>}</dd>
            </dl>
          </Panel>

          {staff && (
            <Panel title="Work on it" data-testid="request-work">
              {req.status === "done" ? (
                <p className="muted">This request is done. It cannot change any more.</p>
              ) : !req.assigned_to ? (
                <AssignForm action={assignToMe} requestId={req.id} />
              ) : canMove ? (
                <StatusForm key={req.status} action={setRequestStatus} requestId={req.id} options={nextStatuses(req.status)} />
              ) : (
                <p className="muted">{req.assigned_name} is working on this request. Only they (or a Staff admin) can move it.</p>
              )}
            </Panel>
          )}
          {staff && (
            <Panel title="Internal notes" aside={<Badge tone="warn" icon={Lock}>Staff only</Badge>}>
              <NoteForm action={addRequestNote} requestId={req.id} />
            </Panel>
          )}
          <p className="muted small">
            <Link href="/requests">Back to requests</Link>
          </p>
        </div>
      </div>
    </AppShell>
  );
}

import { CircleCheck, CircleDashed } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { Badge, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { formatCents } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// Usage (F4): records used this month, records left and extra charges so far.
// Owner and Admin only, checked here and again in the database
// (public.company_usage refuses everyone else). Every number is counted from
// contact_opens, the table the opens are written to, with prices and limits
// from settings, so the page always matches what was really opened.

type Usage = {
  month_start: string;
  used: number;
  included: number;
  records_left: number;
  extra_records: number;
  extra_record_price_cents: number;
  extra_charges_cents: number;
  plan_status: "none" | "active";
};

type OpenRecord = {
  person_id: string;
  opened_at: string;
  opened_by: string | null;
  person: { first_name: string; last_name: string; title: string | null } | null;
  opener: { full_name: string | null; email: string } | null;
};

/** Customers cannot read staff profiles, so a record opened by staff has an opener id but no profile. */
function openerName(r: OpenRecord): { name: string; staff: boolean } {
  if (r.opener) return { name: r.opener.full_name ?? r.opener.email, staff: false };
  return r.opened_by ? { name: "Harbor staff", staff: true } : { name: "A former member", staff: false };
}

function monthName(isoDate: string): string {
  const [y, m] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export default async function UsagePage() {
  const { access, allowed } = await requireSignedIn("usage");
  if (!allowed || access.kind !== "member") {
    return (
      <AppShell access={access} current="/usage">
        <NotAllowed what="Only the Owner or an Admin can see usage and charges." />
      </AppShell>
    );
  }

  const supabase = await createClient();
  const [usage, settings, latest] = await Promise.all([
    supabase.rpc("company_usage"),
    supabase.from("settings").select("plan_price_cents").single(),
    // The real records, newest first. Row-level security limits this to the company.
    supabase
      .from("contact_opens")
      .select("person_id, opened_at, opened_by, person:people(first_name, last_name, title), opener:profiles(full_name, email)")
      .eq("company_id", access.companyId)
      .order("opened_at", { ascending: false })
      .limit(10),
  ]);
  const records = (latest.data ?? []) as unknown as OpenRecord[];

  const u = (usage.data as Usage[] | null)?.[0];
  if (usage.error || !u) {
    return (
      <AppShell access={access} current="/usage">
        <Notice tone="error" title="Usage did not load" role="alert" data-testid="usage-error">
          <p>The database did not answer. Reload the page to try again.</p>
        </Notice>
      </AppShell>
    );
  }
  const price = settings.data?.plan_price_cents as number | undefined;
  const active = u.plan_status === "active";

  return (
    <AppShell access={access} current="/usage">
      <PageHead
        eyebrow={`${access.companyName} · Usage`}
        title="Usage and plan"
        lead={`${monthName(u.month_start)}, US Central time. A record is one person your company opened for the first time. Opening the same person again is free, in any month.`}
        aside={
          active ? (
            <Badge tone="success" icon={CircleCheck}>
              Plan active
            </Badge>
          ) : (
            <Badge tone="neutral" icon={CircleDashed}>
              No plan
            </Badge>
          )
        }
      />

      <section className="stats" aria-label="This month" data-testid="usage">
        <div className="stat">
          <span className="stat-label">Used this month</span>
          <span className="stat-value mono" data-testid="usage-used">
            {u.used}
          </span>
          <span className="stat-note">records</span>
        </div>
        <div className="stat">
          <span className="stat-label">Left</span>
          <span className="stat-value mono" data-testid="usage-left">
            {u.records_left}
          </span>
          <span className="stat-note">of {u.included} included</span>
        </div>
        <div className="stat">
          <span className="stat-label">Extra charges so far</span>
          <span className="stat-value mono" data-testid="usage-extra">
            {formatCents(u.extra_charges_cents)}
          </span>
          <span className="stat-note">
            {u.extra_records} extra {u.extra_records === 1 ? "record" : "records"} × {formatCents(u.extra_record_price_cents)}
          </span>
        </div>
      </section>

      <div className="columns columns-wide-narrow">
        <Panel title="Latest records">
          {records.length > 0 ? (
            <ul className="list-plain log" data-testid="latest-records">
              {records.map((r) => {
                const who = openerName(r);
                return (
                  <li key={r.person_id}>
                    <time dateTime={r.opened_at}>{formatWhen(r.opened_at)}</time>
                    <span>
                      {r.person ? `${r.person.first_name} ${r.person.last_name}` : "A person"}
                      {r.person?.title ? `, ${r.person.title}` : ""}
                      <span className="by">
                        opened by {who.staff ? <Badge tone="ink">Harbor staff</Badge> : who.name}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">Nobody in your company has opened a contact yet.</p>
          )}
        </Panel>
        <Panel title="Your plan">
          {active ? (
            <p className="muted">
              Your plan is active. {price !== undefined && <>It is {formatCents(price)} a month and </>}includes {u.included} records a month. Each
              record after that is {formatCents(u.extra_record_price_cents)}.
            </p>
          ) : (
            <p className="muted" data-testid="no-plan">
              Your company has no active plan. You can search and view people you already opened, but opening new contacts needs an active plan.
            </p>
          )}
          <p className="muted small">
            <Link href="/search">Search people</Link>
          </p>
        </Panel>
      </div>
    </AppShell>
  );
}

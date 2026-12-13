import { Receipt } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CancelPlanForm, StartPlanForm } from "@/components/charge-forms";
import { type ChargeRow, ChargesTable } from "@/components/ChargesTable";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { canChangePlan } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { cancelPlan, startPlan } from "@/lib/charge-actions";
import { planBadge, type PlanStatus } from "@/lib/charges";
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
  plan_status: PlanStatus;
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
  const [usage, settings, latest, chargeRows] = await Promise.all([
    supabase.rpc("company_usage"),
    supabase.from("settings").select("plan_price_cents").single(),
    // The real records, newest first. Row-level security limits this to the company.
    supabase
      .from("contact_opens")
      .select("person_id, opened_at, opened_by, person:people(first_name, last_name, title), opener:profiles(full_name, email)")
      .eq("company_id", access.companyId)
      .order("opened_at", { ascending: false })
      .limit(10),
    // Row-level security returns only issued charges (never drafts) to the Owner and Admins.
    supabase.from("charges").select("*").eq("company_id", access.companyId).order("created_at", { ascending: false }).limit(20),
  ]);
  const charges = (chargeRows.data ?? []) as ChargeRow[];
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
  const pending = u.plan_status === "pending";
  const badge = planBadge(u.plan_status);
  const owner = canChangePlan(access);
  const priceText = price !== undefined ? formatCents(price) : "";

  return (
    <AppShell access={access} current="/usage">
      <PageHead
        eyebrow={`${access.companyName} · Usage`}
        title="Usage and plan"
        lead={`${monthName(u.month_start)}, US Central time. A record is one person your company opened for the first time. Opening the same person again is free, in any month.`}
        aside={
          <Badge tone={badge.tone} icon={badge.icon}>
            <span data-testid="plan-status">{badge.label}</span>
          </Badge>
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
        <Panel title="Your plan" data-testid="plan-panel">
          {active && (
            <p className="muted">
              Your plan is active. It includes {u.included} records a month. Each record after that is {formatCents(u.extra_record_price_cents)}.
            </p>
          )}
          {pending && (
            <p className="muted" data-testid="plan-pending">
              Your plan starts once the plan charge below is paid. Until then, opening new contacts is not possible. People your company
              already opened stay free to view.
            </p>
          )}
          {!active && !pending && (
            <p className="muted" data-testid="no-plan">
              Your company has no active plan. You can search and view people you already opened, but opening new contacts needs an active plan.
              {priceText && ` The plan is ${priceText} a month and includes ${u.included} records.`}
            </p>
          )}
          {owner && !active && !pending && priceText && <StartPlanForm action={startPlan} priceText={priceText} />}
          {owner && (active || pending) && <CancelPlanForm action={cancelPlan} pending={pending} />}
          {!owner && <p className="muted small">Only the Owner can start or cancel the plan.</p>}
          <p className="muted small">
            <Link href="/search">Search people</Link>
          </p>
        </Panel>
      </div>

      <Panel title="Charges">
        {charges.length > 0 ? (
          <ChargesTable rows={charges} />
        ) : (
          <EmptyState icon={Receipt} title="No charges yet">
            Charges issued to your company show here, with a payment link.
          </EmptyState>
        )}
      </Panel>
    </AppShell>
  );
}

import { FileQuestion, UserPlus } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { SaveEmailForm, SendCampaignForm } from "@/components/campaign-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { saveCampaignEmail, sendCampaign } from "@/lib/campaign-actions";
import { addOutcome, campaignBadge, type CampaignStatus, recipientBadge, type RecipientStatus } from "@/lib/campaigns";
import { isUuid } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// One campaign (F5): the email, the people in it and what happened to each.
// Row-level security decides what can be read: the company's Owner, Admins
// and Recruiters, and staff. Recipients never show an email address; the
// outbox (which holds them) is staff only. Nothing says a test email was
// delivered: sent emails read "Sent · test mode, not delivered".

type Campaign = {
  id: string;
  company_id: string;
  name: string;
  subject: string;
  body: string;
  status: CampaignStatus;
  created_at: string;
  sent_at: string | null;
  company: { name: string } | null;
};

type Recipient = {
  id: number;
  status: RecipientStatus;
  reason: string | null;
  mode: string | null;
  person: { first_name: string; last_name: string; title: string | null; company_name: string | null } | null;
};

function num(v: string | string[] | undefined): number {
  const n = Number.parseInt(Array.isArray(v) ? v[0] : (v ?? ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export default async function CampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { access, allowed } = await requireSignedIn("campaigns");
  if (!allowed) {
    return (
      <AppShell access={access} current="/campaigns">
        <NotAllowed what="Hiring managers can see their company's requests and jobs, but not campaigns." />
      </AppShell>
    );
  }
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();

  let campaign: Campaign | null = null;
  let recipients: Recipient[] = [];
  if (isUuid(id)) {
    const [c, r] = await Promise.all([
      supabase.from("campaigns").select("id, company_id, name, subject, body, status, created_at, sent_at, company:companies(name)").eq("id", id).maybeSingle(),
      supabase
        .from("campaign_recipients")
        .select("id, status, reason, mode, person:people(first_name, last_name, title, company_name)")
        .eq("campaign_id", id)
        .order("id"),
    ]);
    campaign = (c.data as unknown as Campaign | null) ?? null;
    recipients = (r.data ?? []) as unknown as Recipient[];
  }

  if (!campaign) {
    return (
      <AppShell access={access} current="/campaigns">
        <PageHead eyebrow="Campaigns" title="Campaign" />
        <Panel>
          <EmptyState icon={FileQuestion} title="This campaign is not available">
            It does not exist, or it belongs to another company.
          </EmptyState>
          <p>
            <Link href="/campaigns">Back to campaigns</Link>
          </p>
        </Panel>
      </AppShell>
    );
  }

  const badge = campaignBadge(campaign.status);
  const count = (s: RecipientStatus) => recipients.filter((r) => r.status === s).length;
  const sendable = count("queued");
  const draft = campaign.status === "draft";
  const ready = draft && campaign.subject.trim() !== "" && campaign.body.trim() !== "" && recipients.length > 0;
  const added = sp.added !== undefined ? addOutcome({ status: "added", added: num(sp.added), blocked: num(sp.blocked), new_opens: num(sp.records), opens_left_today: null }) : null;
  const searchHref = access.kind === "staff" ? `/search?customer=${campaign.company_id}` : "/search";

  return (
    <AppShell access={access} current="/campaigns">
      <PageHead
        eyebrow={`${campaign.company?.name ?? ""} · Campaign`}
        title={campaign.name}
        lead={
          campaign.sent_at
            ? `Sent ${formatWhen(campaign.sent_at)} (US Central time) in test mode. Nothing was delivered.`
            : "Test mode: the email connector sends nothing. Each person gets this campaign at most once."
        }
        aside={
          <Badge tone={badge.tone}>
            <span data-testid="campaign-status">{badge.label}</span>
          </Badge>
        }
      />

      {sp.send !== undefined && (
        <Notice tone="success" role="status" data-testid="send-notice">
          <p>
            {sp.send === "already_sent"
              ? "This campaign was already sent. Nobody gets it twice."
              : sp.send === "pending"
                ? "Some emails are still being confirmed. Reload in a few minutes."
                : "Campaign sent in test mode. Nothing was delivered."}
          </p>
        </Notice>
      )}

      {added?.ok && (
        <Notice tone="success" role="status" data-testid="added-notice">
          <p>{added.text}</p>
        </Notice>
      )}

      <section className="stats" aria-label="Recipients" data-testid="campaign-counts">
        <div className="stat">
          <span className="stat-label">Sent · test mode, not delivered</span>
          <span className="stat-value mono" data-testid="count-sent">
            {count("sent")}
          </span>
          <span className="stat-note">{count("queued")} queued</span>
        </div>
        <div className="stat">
          <span className="stat-label">Failed</span>
          <span className="stat-value mono" data-testid="count-failed">
            {count("failed")}
          </span>
          <span className="stat-note">not sent</span>
        </div>
        <div className="stat">
          <span className="stat-label">Blocked</span>
          <span className="stat-value mono" data-testid="count-blocked">
            {count("blocked")}
          </span>
          <span className="stat-note">never emailed</span>
        </div>
      </section>

      <div className="columns-wide-narrow">
        <Panel title="Email">
          {draft ? (
            <SaveEmailForm action={saveCampaignEmail} campaignId={campaign.id} subject={campaign.subject} body={campaign.body} />
          ) : (
            <div className="form" data-testid="campaign-email-sent">
              <p className="name">{campaign.subject}</p>
              <pre className="email-preview">{campaign.body}</pre>
              <p className="muted small">The email cannot change once sending starts.</p>
            </div>
          )}
        </Panel>

        <Panel title="Send">
          {draft && (
            <>
              <p className="muted small">
                <Link href={searchHref}>
                  <UserPlus aria-hidden size={14} /> Add people from search
                </Link>
              </p>
              {ready ? (
                <SendCampaignForm action={sendCampaign} campaignId={campaign.id} count={sendable} resume={false} />
              ) : (
                <p className="muted" data-testid="not-ready">
                  {recipients.length === 0 ? "Add people from search first." : "Write and save a subject and a message first."}
                </p>
              )}
            </>
          )}
          {campaign.status === "sending" && (
            <>
              <Notice tone="warn" title="Sending did not finish" data-testid="sending-interrupted">
                <p>
                  Sending started but was interrupted. Resuming sends only the emails that were never handed to the connector. An email that may
                  already have gone is marked Failed, never sent again.
                </p>
              </Notice>
              <SendCampaignForm action={sendCampaign} campaignId={campaign.id} count={sendable} resume />
            </>
          )}
          {campaign.status === "sent" && <p className="muted">Sent. Nobody gets this campaign twice, so it cannot be sent again.</p>}
        </Panel>
      </div>

      <Panel title="People">
        {recipients.length > 0 ? (
          <div className="table-wrap">
            <table className="table" data-testid="recipients">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Title</th>
                  <th>Company</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recipients.map((r) => {
                  const b = recipientBadge(r.status, r.mode, r.reason);
                  const name = r.person ? `${r.person.first_name} ${r.person.last_name}` : "A person";
                  return (
                    <tr key={r.id} data-testid="recipient" data-status={r.status}>
                      <td className="name">{name}</td>
                      <td data-label="Title">{r.person?.title}</td>
                      <td data-label="Company">{r.person?.company_name}</td>
                      <td data-label="Status">
                        <Badge tone={b.tone} icon={b.icon}>
                          {b.label}
                        </Badge>
                        {r.status === "failed" && r.reason && <span className="muted small recipient-reason"> {r.reason}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={UserPlus} title="Nobody in this campaign yet">
            Tick people in search and press Add selected to a campaign.
          </EmptyState>
        )}
      </Panel>
    </AppShell>
  );
}

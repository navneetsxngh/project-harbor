import { Megaphone } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CreateCampaignForm } from "@/components/campaign-forms";
import { Badge, EmptyState, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { createCampaign } from "@/lib/campaign-actions";
import { campaignBadge, type CampaignStatus } from "@/lib/campaigns";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// Campaigns (F5). Row-level security lists the company's own campaigns for
// the Owner, Admins and Recruiters, and every campaign for staff.

type Row = {
  id: string;
  name: string;
  status: CampaignStatus;
  created_at: string;
  sent_at: string | null;
  company: { name: string } | null;
  recipients: { count: number }[];
};

export default async function CampaignsPage() {
  const { access, allowed } = await requireSignedIn("campaigns");
  if (!allowed) {
    return (
      <AppShell access={access} current="/campaigns">
        <NotAllowed what="Hiring managers can see their company's requests and jobs, but not campaigns." />
      </AppShell>
    );
  }
  const staff = access.kind === "staff";
  const supabase = await createClient();
  const [campaigns, customers] = await Promise.all([
    supabase
      .from("campaigns")
      .select("id, name, status, created_at, sent_at, company:companies(name), recipients:campaign_recipients(count)")
      .order("created_at", { ascending: false })
      .limit(100),
    staff ? supabase.from("companies").select("id, name").order("name") : Promise.resolve({ data: null }),
  ]);
  const rows = (campaigns.data ?? []) as unknown as Row[];

  return (
    <AppShell access={access} current="/campaigns">
      <PageHead
        eyebrow={staff ? "Harbor staff · Campaigns" : `${access.kind === "member" ? access.companyName : ""} · Campaigns`}
        title="Campaigns"
        lead="Pick people in search, add them to a campaign, write the email and send it. Test mode: nothing is delivered."
      />
      <div className="columns-wide-narrow">
        <Panel title={staff ? "All campaigns" : "Your campaigns"}>
          {rows.length > 0 ? (
            <div className="table-wrap">
              <table className="table" data-testid="campaigns">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    {staff && <th>Customer</th>}
                    <th>People</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const b = campaignBadge(c.status);
                    return (
                      <tr key={c.id}>
                        <td className="name">
                          <Link href={`/campaigns/${c.id}`}>{c.name}</Link>
                          <br />
                          <span className="muted small">{formatWhen(c.sent_at ?? c.created_at)}</span>
                        </td>
                        {staff && <td data-label="Customer">{c.company?.name}</td>}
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
          ) : (
            <EmptyState icon={Megaphone} title="No campaigns yet">
              Create one here, or tick people in search and add them to a new campaign.
            </EmptyState>
          )}
        </Panel>
        <Panel title="New campaign">
          <CreateCampaignForm action={createCampaign} customers={staff ? ((customers.data ?? []) as { id: string; name: string }[]) : undefined} />
          <p className="muted small">
            Then add people from <Link href="/search">Search people</Link>.
          </p>
        </Panel>
      </div>
    </AppShell>
  );
}

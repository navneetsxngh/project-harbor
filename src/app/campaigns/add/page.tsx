import { Ban, Users } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { ConfirmAddForm, CreateCampaignForm } from "@/components/campaign-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { addToCampaign, createCampaign } from "@/lib/campaign-actions";
import { type Preview, campaignErrorMessage, passesDailyLimit, previewText } from "@/lib/campaigns";
import { isUuid } from "@/lib/contacts";
import { createClient } from "@/lib/supabase/server";

// Adding people picked in search to a campaign. Step 1: choose a draft
// campaign (or create one). Step 2: the database says how many records it
// will use (public.preview_campaign_add), and the customer confirms. Nothing
// is opened or added before the confirm, and the confirm never uses more
// records than it showed (public.add_to_campaign checks).

type Params = Record<string, string | string[] | undefined>;

function list(v: string | string[] | undefined): string[] {
  return (Array.isArray(v) ? v : v ? [v] : []).filter(isUuid);
}

export default async function AddToCampaignPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { access, allowed } = await requireSignedIn("campaigns");
  if (!allowed) {
    return (
      <AppShell access={access} current="/campaigns">
        <NotAllowed what="Hiring managers cannot add people to campaigns." />
      </AppShell>
    );
  }
  const params = await searchParams;
  const people = [...new Set(list(params.person))].slice(0, 100);
  const campaignId = list(params.campaign)[0] ?? "";
  const customer = access.kind === "staff" ? list(params.customer)[0] ?? "" : "";
  const companyId = access.kind === "member" ? access.companyId : customer;

  if (people.length === 0 || !companyId) {
    return (
      <AppShell access={access} current="/campaigns">
        <PageHead eyebrow="Campaigns" title="Add people to a campaign" />
        <Panel>
          <EmptyState icon={Users} title={people.length === 0 ? "Nobody is picked" : "Pick a customer first"}>
            {people.length === 0
              ? "Go to search, tick the people you want, then press Add selected to a campaign."
              : "Staff pick the customer they work for in search before adding people."}
          </EmptyState>
          <p>
            <Link href="/search">Back to search</Link>
          </p>
        </Panel>
      </AppShell>
    );
  }

  const supabase = await createClient();
  const [picked, drafts, company] = await Promise.all([
    supabase.from("people").select("id, first_name, last_name, title, company_name, on_dnc").in("id", people),
    supabase.from("campaigns").select("id, name").eq("company_id", companyId).eq("status", "draft").order("created_at", { ascending: false }),
    supabase.from("companies").select("name").eq("id", companyId).maybeSingle(),
  ]);
  const draftList = (drafts.data ?? []) as { id: string; name: string }[];
  const chosen = draftList.find((d) => d.id === campaignId) ?? null;

  let preview: Preview | null = null;
  let previewError: string | null = null;
  if (chosen) {
    const { data, error } = await supabase.rpc("preview_campaign_add", { p_campaign_id: chosen.id, p_person_ids: people });
    if (error) previewError = campaignErrorMessage(error.code, error.message);
    else preview = (data as Preview[] | null)?.[0] ?? null;
  }
  const toAdd = preview ? preview.selected - preview.already_in : 0;
  const overLimit = preview ? passesDailyLimit(preview) : false;

  return (
    <AppShell access={access} current="/campaigns">
      <PageHead
        eyebrow={`${company.data?.name ?? ""} · Campaigns`}
        title="Add people to a campaign"
        lead={`${people.length} ${people.length === 1 ? "person" : "people"} picked in search.`}
      />

      <div className="columns-wide-narrow">
        <Panel title="Picked">
          <ul className="list-plain" data-testid="picked">
            {(picked.data ?? []).map((p) => (
              <li key={p.id}>
                <span className="name">
                  {p.first_name} {p.last_name}
                </span>
                {p.title ? <span className="muted">, {p.title}</span> : null}
                {p.on_dnc && (
                  <>
                    {" "}
                    <Badge tone="danger" icon={Ban}>
                      Do not contact
                    </Badge>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={chosen ? `Add to ${chosen.name}` : "Choose a campaign"}>
          {!chosen && (
            <>
              {draftList.length > 0 && (
                <form action="/campaigns/add" method="get" className="form" data-testid="choose-campaign">
                  {people.map((p) => (
                    <input key={p} type="hidden" name="person" value={p} />
                  ))}
                  {customer && <input type="hidden" name="customer" value={customer} />}
                  <div className="field">
                    <label htmlFor="campaign">Draft campaign</label>
                    <select id="campaign" name="campaign" required defaultValue="">
                      <option value="">Pick a campaign</option>
                      {draftList.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <button type="submit" className="button secondary">
                      Next: see the records it uses
                    </button>
                  </div>
                </form>
              )}
              <p className="muted small">{draftList.length > 0 ? "Or start a new campaign:" : "Start a new campaign for them:"}</p>
              <CreateCampaignForm action={createCampaign} customer={customer || undefined} people={people} />
            </>
          )}

          {chosen && previewError && (
            <Notice tone="error" title="Cannot add these people" role="alert" data-testid="preview-error">
              <p>{previewError}</p>
            </Notice>
          )}

          {chosen && preview && (
            <div className="form" data-testid="preview">
              <ul className="preview-list">
                {previewText(preview).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {preview.new_opens > 0 && !preview.plan_active && (
                <Notice tone="warn" title="No active plan">
                  <p>Opening new people needs an active plan. Confirming will add nobody.</p>
                </Notice>
              )}
              {overLimit && (
                <Notice tone="warn" title="Over today's limit" data-testid="over-limit">
                  <p>
                    Only {preview.opens_left_today} new {preview.opens_left_today === 1 ? "contact" : "contacts"} can be opened today, for all customers
                    together, so Confirm is turned off. Pick fewer new people, or try again after midnight US Central time.
                  </p>
                </Notice>
              )}
              {toAdd > 0 ? (
                <ConfirmAddForm
                  action={addToCampaign}
                  campaignId={chosen.id}
                  people={people}
                  newOpens={preview.new_opens}
                  disabled={overLimit}
                  label={`Confirm: add ${toAdd} ${toAdd === 1 ? "person" : "people"}, use ${preview.new_opens} ${preview.new_opens === 1 ? "record" : "records"}`}
                />
              ) : (
                <p className="muted">Everyone picked is already in this campaign.</p>
              )}
              <p className="muted small">
                <Link href={`/campaigns/${chosen.id}`}>Back to the campaign</Link>
              </p>
            </div>
          )}
        </Panel>
      </div>
    </AppShell>
  );
}

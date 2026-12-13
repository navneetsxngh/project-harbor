import { Receipt } from "lucide-react";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CreateChargeForm } from "@/components/charge-forms";
import { type ChargeRow, ChargesTable } from "@/components/ChargesTable";
import { EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { canManageCharges } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { createCharge } from "@/lib/charge-actions";
import { createClient } from "@/lib/supabase/server";

// Staff charges (F4). Every staff member reads every charge; only a Staff
// admin creates, issues, voids or marks charges paid. The page shows the
// buttons only to a Staff admin, and the server action and the database
// check the role again.

export default async function StaffChargesPage() {
  const { access, allowed } = await requireSignedIn("staff_charges");
  if (!allowed) {
    return (
      <AppShell access={access} current="/staff/charges">
        <NotAllowed what="Only Harbor staff can see this page." />
      </AppShell>
    );
  }
  const manage = canManageCharges(access);

  const supabase = await createClient();
  const [charges, customers] = await Promise.all([
    supabase.from("charges").select("*, company:companies(name)").order("created_at", { ascending: false }).limit(100),
    supabase.from("companies").select("id, name").order("name"),
  ]);
  const rows = (charges.data ?? []) as ChargeRow[];

  return (
    <AppShell access={access} current="/staff/charges">
      <PageHead
        eyebrow="Harbor staff · Billing"
        title="Charges"
        lead="Charges for every customer, newest first. Customers see a charge only once it is issued. Paid and void are final."
      />

      {charges.error && (
        <Notice tone="error" title="Charges did not load" role="alert">
          <p>Reload the page to try again.</p>
        </Notice>
      )}

      {manage ? (
        <Panel title="New charge">
          <CreateChargeForm action={createCharge} customers={(customers.data ?? []) as { id: string; name: string }[]} />
        </Panel>
      ) : (
        <Notice tone="warn" title="Read only" data-testid="charges-read-only">
          <p>Only a Staff admin can create, issue, void or mark charges paid.</p>
        </Notice>
      )}

      <Panel title="All charges">
        {rows.length > 0 ? (
          <ChargesTable rows={rows} showCompany manage={manage} />
        ) : (
          <EmptyState icon={Receipt} title="No charges yet">
            {manage ? "Create a draft above, or wait for an Owner to start a plan." : "Charges show here when a Staff admin creates one or an Owner starts a plan."}
          </EmptyState>
        )}
      </Panel>
    </AppShell>
  );
}

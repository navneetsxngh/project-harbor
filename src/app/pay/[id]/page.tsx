import { FileQuestion } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { type Charge, chargeBadge } from "@/lib/charges";
import { PAYMENT_TEST_NOTE } from "@/lib/connectors/payments";
import { formatCents, isUuid } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// The payment link (payments connector, test mode). No payment provider is
// chosen and nothing may cost money, so this page only shows the charge and
// says nothing is charged. Opening it only reads: it changes nothing, and
// only a Staff admin marks a charge paid. Row-level security decides what can
// be read: the Owner and Admins see their own issued charges, staff see all,
// and a draft is "not found" for customers.

export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { access, allowed } = await requireSignedIn("pay");
  if (!allowed) {
    return (
      <AppShell access={access} current="/usage">
        <NotAllowed what="Only the Owner, Admins and Harbor staff can see charges." />
      </AppShell>
    );
  }

  const { id } = await params;
  let charge: Charge | null = null;
  if (isUuid(id)) {
    const supabase = await createClient();
    const { data } = await supabase.from("charges").select("*").eq("id", id).maybeSingle();
    charge = (data as Charge | null) ?? null;
  }
  const back = access.kind === "staff" ? "/staff/charges" : "/usage";

  return (
    <AppShell access={access} current={back}>
      <PageHead eyebrow="Payment" title="Pay a charge" />
      <Notice tone="test" title={PAYMENT_TEST_NOTE} data-testid="pay-test-mode">
        <p>
          This is a test payment page. No payment provider is connected, no card is asked for, and no money moves. Opening this page does not
          mark anything paid. In this test, Harbor staff mark a charge paid by hand.
        </p>
      </Notice>
      {charge ? (
        <Panel title={charge.description} data-testid="pay-charge">
          <p className="pay-amount" data-testid="pay-amount">
            {formatCents(charge.amount_cents)}
          </p>
          <p>
            <Badge tone={chargeBadge(charge.status).tone} icon={chargeBadge(charge.status).icon}>
              <span data-testid="pay-status">{chargeBadge(charge.status).label}</span>
            </Badge>
          </p>
          {charge.issued_at && <p className="muted small">Issued {formatWhen(charge.issued_at)} (US Central time)</p>}
          <p className="muted small">
            <Link href={back}>Back to {access.kind === "staff" ? "charges" : "usage and plan"}</Link>
          </p>
        </Panel>
      ) : (
        <Panel>
          <EmptyState icon={FileQuestion} title="This charge is not available">
            It does not exist, or it has not been issued to your company.
          </EmptyState>
        </Panel>
      )}
    </AppShell>
  );
}

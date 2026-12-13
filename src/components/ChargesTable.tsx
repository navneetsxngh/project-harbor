import Link from "next/link";
import { changeCharge } from "@/lib/charge-actions";
import { type Charge, chargeBadge } from "@/lib/charges";
import { paymentLink } from "@/lib/connectors/payments";
import { formatCents } from "@/lib/contacts";
import { formatWhen } from "@/lib/log-text";
import { ChargeOpForm } from "./charge-forms";
import { Badge } from "./ui";

export type ChargeRow = Charge & { company?: { name: string } | null };

/**
 * Charges as a table (cards on phones). What is listed is decided by
 * row-level security: customers only ever receive issued charges. `manage`
 * adds the Staff admin buttons; the database checks the role again.
 */
export function ChargesTable({ rows, showCompany = false, manage = false }: { rows: ChargeRow[]; showCompany?: boolean; manage?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="table" data-testid="charges">
        <thead>
          <tr>
            {showCompany && <th>Customer</th>}
            <th>Charge</th>
            <th>Amount</th>
            <th>Status</th>
            <th>Payment link</th>
            {manage && (
              <th>
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const badge = chargeBadge(c.status);
            const when = c.paid_at ?? c.voided_at ?? c.issued_at ?? c.created_at;
            return (
              <tr key={c.id} data-charge-id={c.id} data-testid="charge-row">
                {showCompany && (
                  <td className="name" data-label="Customer">
                    {c.company?.name ?? "—"}
                  </td>
                )}
                <td data-label="Charge">
                  <span className="name">{c.description}</span>
                  <br />
                  <span className="muted small">
                    {c.kind === "plan" ? "Plan" : "Other"} · <time dateTime={when}>{formatWhen(when)}</time>
                    {c.void_reason ? ` · ${c.void_reason}` : ""}
                  </span>
                </td>
                <td className="money" data-label="Amount">
                  {formatCents(c.amount_cents)}
                </td>
                <td data-label="Status">
                  <Badge tone={badge.tone} icon={badge.icon}>
                    {badge.label}
                  </Badge>
                </td>
                <td data-label="Payment link">
                  {c.status === "issued" ? (
                    <Link href={paymentLink(c.id)} data-testid="payment-link">
                      Open payment page
                    </Link>
                  ) : (
                    <span className="muted small">{c.status === "draft" ? "After issuing" : "—"}</span>
                  )}
                </td>
                {manage && (
                  <td>
                    <div className="ops">
                      {c.status === "draft" && <ChargeOpForm action={changeCharge} chargeId={c.id} op="issue" />}
                      {c.status === "issued" && <ChargeOpForm action={changeCharge} chargeId={c.id} op="paid" />}
                      {(c.status === "draft" || c.status === "issued") && <ChargeOpForm action={changeCharge} chargeId={c.id} op="void" />}
                      {(c.status === "paid" || c.status === "void") && <span className="muted small">Final</span>}
                    </div>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

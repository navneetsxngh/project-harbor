"use client";
// One search result with its "Show contact" button. The details appear in a
// row under the person, only after the database has opened them
// (public.open_contact). Mobile numbers never reach the browser: the database
// returns only the direct number.

import { Ban, CircleCheck, Eye, Mail, Phone, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { openContact, type OpenState } from "@/lib/contact-actions";
import { DNC_NOTE, NO_DIRECT_NUMBER, formatPhone } from "@/lib/contacts";
import { Badge, Notice } from "./ui";

export type PersonView = {
  id: string;
  first_name: string;
  last_name: string;
  title: string | null;
  company_name: string | null;
  city: string | null;
  state: string | null;
  on_dnc: boolean;
};

export function PersonRow({
  person: p,
  opened,
  canOpen,
  customerId,
  pickForm,
}: {
  person: PersonView;
  opened: boolean;
  canOpen: boolean;
  customerId: string | null;
  /** The id of the "add to a campaign" form this row's checkbox belongs to. */
  pickForm?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<OpenState | null>(null);
  const name = `${p.first_name} ${p.last_name}`;
  const isOpen = opened || (state?.ok ?? false);

  function show() {
    startTransition(async () => {
      const result = await openContact(p.id, customerId);
      setState(result);
      // A new open changes the records left in the rail and the Opened badge.
      if (result.ok && result.newOpen) router.refresh();
    });
  }

  return (
    <>
      <tr data-testid="person" data-person-id={p.id}>
        <td className="name">
          {pickForm ? (
            <label className="pick">
              <input type="checkbox" form={pickForm} name="person" value={p.id} aria-label={`Select ${name}`} />
              {name}
            </label>
          ) : (
            name
          )}
        </td>
        <td data-label="Title">{p.title}</td>
        <td data-label="Company">{p.company_name}</td>
        <td data-label="Location">{[p.city, p.state].filter(Boolean).join(", ")}</td>
        <td className="status-cell">
          {p.on_dnc && (
            <Badge tone="danger" icon={Ban}>
              Do not contact
            </Badge>
          )}
          {isOpen && (
            <Badge tone="success" icon={CircleCheck}>
              Opened
            </Badge>
          )}
        </td>
        <td className="action-cell">
          {canOpen && (
            <button
              type="button"
              className="button secondary small"
              onClick={show}
              disabled={pending}
              aria-label={`${isOpen ? "View, free" : "Show contact"}: ${name}`}
            >
              {isOpen ? <Eye aria-hidden size={16} /> : <UserRound aria-hidden size={16} />}
              {pending ? "Opening…" : isOpen ? "View, free" : "Show contact"}
            </button>
          )}
        </td>
      </tr>
      {state && (
        <tr className="contact-row" data-testid="contact" aria-live="polite">
          <td colSpan={6}>
            {state.ok ? (
              <div className="contact-card">
                <div className="contact-fields">
                  <span className="contact-field">
                    <Mail aria-hidden size={16} />
                    <span className="sr-only">Email </span>
                    <span className="mono" data-testid="contact-email">
                      {state.email}
                    </span>
                  </span>
                  <span className="contact-field">
                    <Phone aria-hidden size={16} />
                    <span className="sr-only">Direct number </span>
                    <span className={state.directPhone ? "mono" : "muted"} data-testid="contact-phone">
                      {formatPhone(state.directPhone) ?? NO_DIRECT_NUMBER}
                    </span>
                  </span>
                  <Badge tone="success" icon={CircleCheck} className="contact-outcome">
                    {state.badge}
                  </Badge>
                </div>
                {state.onDnc && (
                  <p className="contact-dnc" data-testid="contact-dnc">
                    <Ban aria-hidden size={14} />
                    {DNC_NOTE}
                  </p>
                )}
              </div>
            ) : (
              <Notice tone={state.tone} title={state.title} role="alert" data-testid="contact-refused">
                <p>{state.text}</p>
              </Notice>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

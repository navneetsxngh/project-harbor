"use client";
// Forms for the plan and charges. They only show state: every check happens
// in the server action and again in the database. A double click cannot make
// a second charge: the button is disabled while busy, and the database locks
// the company and returns the same charge anyway.

import { Ban, CircleCheck, Play, Plus, Send, X } from "lucide-react";
import { useActionState, useState } from "react";
import type { ChargeActionState } from "@/lib/charge-actions";
import { Field, Notice } from "./ui";

type Action = (prev: ChargeActionState, form: FormData) => Promise<ChargeActionState>;

function Result({ state, id }: { state: ChargeActionState; id: string }) {
  if (state?.error)
    return (
      <Notice tone="error" role="alert" data-testid={`${id}-error`}>
        <p>{state.error}</p>
      </Notice>
    );
  if (state?.ok)
    return (
      <Notice tone="success" role="status" data-testid={`${id}-ok`}>
        <p>{state.ok}</p>
      </Notice>
    );
  return null;
}

export function StartPlanForm({ action, priceText }: { action: Action; priceText: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="start-plan">
      <div>
        <button type="submit" className="button" disabled={pending}>
          <Play aria-hidden size={16} />
          {pending ? "Starting…" : `Start plan · ${priceText} a month`}
        </button>
      </div>
      <p className="hint">This issues one {priceText} charge. The plan becomes active once Harbor staff mark it paid.</p>
      <Result state={state} id="start-plan" />
    </form>
  );
}

export function CancelPlanForm({ action, pending: planPending }: { action: Action; pending: boolean }) {
  const [asking, setAsking] = useState(false);
  const [state, formAction, busy] = useActionState(action, null);
  return (
    <div className="form" data-testid="cancel-plan">
      {!asking ? (
        <div>
          <button type="button" className="button danger" onClick={() => setAsking(true)}>
            <X aria-hidden size={16} />
            Cancel plan
          </button>
        </div>
      ) : (
        <form action={formAction} className="confirm-box" data-testid="cancel-plan-confirm">
          <input type="hidden" name="confirm" value="yes" />
          <p className="confirm-title">Cancel the plan?</p>
          <p className="muted small">
            {planPending
              ? "The unpaid plan charge is voided. "
              : "Your plan stops now. Paid charges stay paid. "}
            New contacts cannot be opened until you start a plan again. People your company already opened stay free to view.
          </p>
          <div className="button-row">
            <button type="submit" className="button danger" disabled={busy}>
              {busy ? "Cancelling…" : "Yes, cancel the plan"}
            </button>
            <button type="button" className="button secondary" onClick={() => setAsking(false)} disabled={busy}>
              Keep my plan
            </button>
          </div>
        </form>
      )}
      <Result state={state} id="cancel-plan" />
    </div>
  );
}

export function CreateChargeForm({ action, customers }: { action: Action; customers: { id: string; name: string }[] }) {
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [state, formAction, pending] = useActionState(async (prev: ChargeActionState, form: FormData) => {
    const r = await action(prev, form);
    if (r?.ok) {
      setDescription("");
      setAmount("");
    }
    return r;
  }, null);
  return (
    <form action={formAction} className="form" data-testid="create-charge">
      <div className="charge-row">
        <Field id="charge-company" label="Customer">
          <select id="charge-company" name="company_id" required value={company} onChange={(e) => setCompany(e.target.value)}>
            <option value="">Pick a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field id="charge-description" label="Description">
          <input
            id="charge-description"
            name="description"
            required
            maxLength={200}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Extra records, November"
          />
        </Field>
        <Field id="charge-amount" label="Amount (USD)">
          <input
            id="charge-amount"
            name="amount"
            required
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="120.00"
          />
        </Field>
      </div>
      <div>
        <button type="submit" className="button" disabled={pending}>
          <Plus aria-hidden size={16} />
          {pending ? "Saving…" : "Save draft"}
        </button>
      </div>
      <p className="hint">A draft stays hidden from the customer until you issue it.</p>
      <Result state={state} id="create-charge" />
    </form>
  );
}

const OPS = {
  issue: { label: "Issue", confirm: "Issue to the customer", icon: Send, tone: "secondary" },
  paid: { label: "Mark paid", confirm: "Yes, mark paid (final)", icon: CircleCheck, tone: "secondary" },
  void: { label: "Void", confirm: "Yes, void (final)", icon: Ban, tone: "danger" },
} as const;

/** One charge action with a confirm step: paid and void cannot be undone. */
export function ChargeOpForm({ action, chargeId, op }: { action: Action; chargeId: string; op: keyof typeof OPS }) {
  const spec = OPS[op];
  const [asking, setAsking] = useState(false);
  const [state, formAction, pending] = useActionState(action, null);
  const Icon = spec.icon;
  return (
    <div className="op">
      {!asking ? (
        <button type="button" className={`button small ${spec.tone}`} onClick={() => setAsking(true)} data-testid={`op-${op}`}>
          <Icon aria-hidden size={14} />
          {spec.label}
        </button>
      ) : (
        <form action={formAction} className="inline-form">
          <input type="hidden" name="charge_id" value={chargeId} />
          <input type="hidden" name="op" value={op} />
          {op === "void" && <input name="reason" maxLength={200} placeholder="Reason (optional)" aria-label="Reason for voiding" className="small-input" />}
          <button type="submit" className={`button small ${op === "void" ? "danger" : ""}`.trim()} disabled={pending}>
            {pending ? "Saving…" : spec.confirm}
          </button>
          <button type="button" className="button small plain" onClick={() => setAsking(false)} disabled={pending}>
            Back
          </button>
        </form>
      )}
      {state?.error && (
        <span className="inline-error" role="alert">
          {state.error}
        </span>
      )}
    </div>
  );
}

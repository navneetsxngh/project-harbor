"use client";
// Request forms. They only show state: every check happens in the server
// action and again in the database. Buttons are disabled while busy. Forms
// keep what people typed when something is refused.

import { BellRing, Hand, Lock, MessageSquare, Send } from "lucide-react";
import { useActionState, useState } from "react";
import type { RequestState } from "@/lib/request-actions";
import { type RequestStatus, STATUS_LABELS } from "@/lib/requests";
import { Field, Notice } from "./ui";

type Action = (prev: RequestState, form: FormData) => Promise<RequestState>;

function Result({ state, id }: { state: RequestState; id: string }) {
  if (state?.error)
    return (
      <Notice tone={state.error.title.startsWith("Not allowed") ? "error" : "warn"} title={state.error.title} role="alert" data-testid={`${id}-error`}>
        <p>{state.error.text}</p>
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

export function NewRequestForm({
  action,
  customers,
  customer,
}: {
  action: Action;
  /** Staff only: the customers to choose from. */
  customers?: { id: string; name: string }[];
  /** Staff only: a customer already chosen (the customer workspace). */
  customer?: string;
}) {
  const [v, setV] = useState({ role_title: "", location: "", headcount: "1", notes: "", customer: customer ?? "" });
  const [state, formAction, pending] = useActionState(action, null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <form action={formAction} className="form" data-testid="new-request">
      {customer && <input type="hidden" name="customer" value={customer} />}
      {customers && !customer && (
        <Field id="request-customer" label="Customer">
          <select id="request-customer" name="customer" required value={v.customer} onChange={set("customer")}>
            <option value="">Pick a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field id="request-role" label="Role to hire">
        <input id="request-role" name="role_title" required maxLength={200} placeholder="CFO" autoComplete="off" value={v.role_title} onChange={set("role_title")} />
      </Field>
      <Field id="request-location" label="Location">
        <input id="request-location" name="location" required maxLength={200} placeholder="Dallas, TX" autoComplete="off" value={v.location} onChange={set("location")} />
      </Field>
      <Field id="request-headcount" label="How many people" hint="From 1 to 100.">
        <input id="request-headcount" name="headcount" type="number" inputMode="numeric" min={1} max={100} required value={v.headcount} onChange={set("headcount")} />
      </Field>
      <Field id="request-notes" label="Notes" hint="Optional. What matters for this hire.">
        <textarea id="request-notes" name="notes" maxLength={5000} value={v.notes} onChange={set("notes")} />
      </Field>
      <div>
        <button type="submit" className="button" disabled={pending}>
          <Send aria-hidden size={16} />
          {pending ? "Sending…" : "Send request"}
        </button>
      </div>
      <Result state={state} id="new-request" />
    </form>
  );
}

function TextForm({
  action,
  requestId,
  id,
  label,
  hint,
  button,
  busy,
  icon: Icon,
  secondary,
}: {
  action: Action;
  requestId: string;
  id: string;
  label: string;
  hint?: string;
  button: string;
  busy: string;
  icon: typeof Send;
  secondary?: boolean;
}) {
  const [body, setBody] = useState("");
  const [state, formAction, pending] = useActionState(async (prev: RequestState, form: FormData) => {
    const r = await action(prev, form);
    if (r?.ok) setBody("");
    return r;
  }, null);
  return (
    <form action={formAction} className="form" data-testid={id}>
      <input type="hidden" name="request_id" value={requestId} />
      <Field id={`${id}-body`} label={label} hint={hint}>
        <textarea id={`${id}-body`} name="body" required maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <div>
        <button type="submit" className={`button${secondary ? " secondary" : ""}`} disabled={pending}>
          <Icon aria-hidden size={16} />
          {pending ? busy : button}
        </button>
      </div>
      <Result state={state} id={id} />
    </form>
  );
}

export function MessageForm({ action, requestId, staff }: { action: Action; requestId: string; staff: boolean }) {
  return (
    <TextForm
      action={action}
      requestId={requestId}
      id="request-message"
      label={staff ? "Message to the customer" : "Message to Harbor staff"}
      hint={staff ? "The customer sees this, with your name." : "Harbor staff working on this request see it."}
      button="Send message"
      busy="Sending…"
      icon={MessageSquare}
    />
  );
}

export function NoteForm({ action, requestId }: { action: Action; requestId: string }) {
  return (
    <TextForm
      action={action}
      requestId={requestId}
      id="request-note"
      label="Internal note"
      hint="Staff only. The customer never sees it."
      button="Save internal note"
      busy="Saving…"
      icon={Lock}
      secondary
    />
  );
}

export function AssignForm({ action, requestId, small }: { action: Action; requestId: string; small?: boolean }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="inline-form" data-testid="assign-request">
      <input type="hidden" name="request_id" value={requestId} />
      <button type="submit" className={`button${small ? " small secondary" : ""}`} disabled={pending}>
        <Hand aria-hidden size={16} />
        {pending ? "Taking…" : "Take this request"}
      </button>
      <Result state={state} id="assign-request" />
    </form>
  );
}

export function StatusForm({ action, requestId, options }: { action: Action; requestId: string; options: RequestStatus[] }) {
  const [status, setStatus] = useState<string>(options[0] ?? "");
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="request-status">
      <input type="hidden" name="request_id" value={requestId} />
      <Field id="request-status-select" label="Move to">
        <select id="request-status-select" name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {options.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </Field>
      <div>
        <button type="submit" className="button" disabled={pending || !status}>
          {pending ? "Saving…" : "Save status"}
        </button>
      </div>
      <Result state={state} id="request-status" />
    </form>
  );
}

export function SendAlertsForm({ action, waiting }: { action: Action; waiting: number }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="send-alerts">
      <div>
        <button type="submit" className="button secondary small" disabled={pending || waiting === 0}>
          <BellRing aria-hidden size={16} />
          {pending ? "Sending…" : `Send saved alerts (${waiting})`}
        </button>
      </div>
      <Result state={state} id="send-alerts" />
    </form>
  );
}

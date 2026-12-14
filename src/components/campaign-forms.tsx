"use client";
// Campaign forms. They only show state: every check happens in the server
// action and again in the database. Buttons are disabled while busy, and the
// database makes a double click harmless anyway (one recipient per person,
// one email per recipient, sending starts once).

import { Plus, Save, Send, UserPlus } from "lucide-react";
import { useActionState, useState } from "react";
import type { CampaignState } from "@/lib/campaign-actions";
import { Field, Notice } from "./ui";

type Action = (prev: CampaignState, form: FormData) => Promise<CampaignState>;

function Result({ state, id }: { state: CampaignState; id: string }) {
  if (state?.error)
    return (
      <Notice tone={state.error.title.startsWith("Not ") ? "error" : "warn"} title={state.error.title} role="alert" data-testid={`${id}-error`}>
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

export function CreateCampaignForm({
  action,
  customers,
  customer,
  people = [],
}: {
  action: Action;
  /** Staff only: the customers to choose from. */
  customers?: { id: string; name: string }[];
  /** Staff only: the customer already picked (from search). */
  customer?: string;
  /** People picked in search, carried to the next step. */
  people?: string[];
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="create-campaign">
      {people.map((p) => (
        <input key={p} type="hidden" name="person" value={p} />
      ))}
      {customer && <input type="hidden" name="customer" value={customer} />}
      {customers && !customer && (
        <Field id="campaign-customer" label="Customer">
          <select id="campaign-customer" name="customer" required defaultValue="">
            <option value="">Pick a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field id="campaign-name" label="Campaign name">
        <input id="campaign-name" name="name" required maxLength={200} placeholder="CFO roles, Dallas" autoComplete="off" />
      </Field>
      <div>
        <button type="submit" className="button" disabled={pending}>
          <Plus aria-hidden size={16} />
          {pending ? "Creating…" : "Create campaign"}
        </button>
      </div>
      <Result state={state} id="create-campaign" />
    </form>
  );
}

export function SaveEmailForm({ action, campaignId, subject, body }: { action: Action; campaignId: string; subject: string; body: string }) {
  const [s, setS] = useState(subject);
  const [b, setB] = useState(body);
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="campaign-email">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <Field id="campaign-subject" label="Subject">
        <input id="campaign-subject" name="subject" maxLength={200} value={s} onChange={(e) => setS(e.target.value)} />
      </Field>
      <Field id="campaign-body" label="Message" hint="A placeholder unsubscribe line is added to every email.">
        <textarea id="campaign-body" name="body" maxLength={20000} value={b} onChange={(e) => setB(e.target.value)} />
      </Field>
      <div>
        <button type="submit" className="button secondary" disabled={pending}>
          <Save aria-hidden size={16} />
          {pending ? "Saving…" : "Save email"}
        </button>
      </div>
      <Result state={state} id="campaign-email" />
    </form>
  );
}

export function ConfirmAddForm({
  action,
  campaignId,
  people,
  newOpens,
  label,
  disabled = false,
}: {
  action: Action;
  campaignId: string;
  people: string[];
  newOpens: number;
  label: string;
  /** Off when the add would pass today's limit. The database refuses it anyway. */
  disabled?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="confirm-add">
      <input type="hidden" name="campaign_id" value={campaignId} />
      <input type="hidden" name="max_new_opens" value={newOpens} />
      {people.map((p) => (
        <input key={p} type="hidden" name="person" value={p} />
      ))}
      <div>
        <button type="submit" className="button" disabled={pending || disabled}>
          <UserPlus aria-hidden size={16} />
          {pending ? "Adding…" : label}
        </button>
      </div>
      <Result state={state} id="confirm-add" />
    </form>
  );
}

export function SendCampaignForm({ action, campaignId, count, resume }: { action: Action; campaignId: string; count: number; resume: boolean }) {
  const [asking, setAsking] = useState(false);
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <div className="form" data-testid="send-campaign">
      {!asking ? (
        <div>
          <button type="button" className="button" onClick={() => setAsking(true)}>
            <Send aria-hidden size={16} />
            {resume ? "Resume sending" : `Send to ${count} ${count === 1 ? "person" : "people"}`}
          </button>
        </div>
      ) : (
        <form action={formAction} className="confirm-box confirm-box-send" data-testid="send-confirm">
          <input type="hidden" name="campaign_id" value={campaignId} />
          <input type="hidden" name="confirm" value="yes" />
          <p className="confirm-title">{resume ? "Resume sending?" : "Send this campaign?"}</p>
          <p className="muted small">
            Test mode: the email connector sends nothing and nothing is delivered. Each person gets this campaign at most once. Blocked people are
            never emailed. Once sending starts, the email and the people cannot change.
          </p>
          {!resume && (
            <label className="check">
              <input type="checkbox" name="fail_one" />
              <span>Test mode only: make one email fail on purpose, to see how Failed looks.</span>
            </label>
          )}
          <div className="button-row">
            <button type="submit" className="button" disabled={pending}>
              {pending ? "Sending…" : resume ? "Yes, resume" : "Yes, send"}
            </button>
            <button type="button" className="button secondary" onClick={() => setAsking(false)} disabled={pending}>
              Not yet
            </button>
          </div>
        </form>
      )}
      <Result state={state} id="send-campaign" />
    </div>
  );
}

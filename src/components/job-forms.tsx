"use client";
// Job forms. They only show state: every check happens in the server action
// and again in the database. Buttons are disabled while busy. Forms keep what
// people typed when something is refused. Nothing here says a job is live.

import { Archive, FlaskConical, Plus, RotateCcw, Save, Upload } from "lucide-react";
import { useActionState, useState } from "react";
import type { JobState } from "@/lib/job-actions";
import type { JobFields } from "@/lib/jobs";
import { Field, Notice } from "./ui";

type Action = (prev: JobState, form: FormData) => Promise<JobState>;

function Result({ state, id }: { state: JobState; id: string }) {
  if (state?.error)
    return (
      <Notice tone={state.error.title === "Not allowed" ? "error" : "warn"} title={state.error.title} role="alert" data-testid={`${id}-error`}>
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

const EMPTY: JobFields = { title: "", location: "", pay_min: "", pay_max: "", description: "" };

/** Create a job, or edit a draft when `job` is given. */
export function JobForm({
  action,
  job,
  jobId,
  customer,
  customers,
}: {
  action: Action;
  job?: JobFields;
  jobId?: string;
  /** Staff only: a customer already chosen (the customer workspace). */
  customer?: string;
  /** Staff only: the customers to choose from. */
  customers?: { id: string; name: string }[];
}) {
  const id = jobId ? "edit-job" : "new-job";
  const [v, setV] = useState<JobFields & { customer: string }>({ ...(job ?? EMPTY), customer: customer ?? "" });
  const [state, formAction, pending] = useActionState(async (prev: JobState, form: FormData) => {
    const r = await action(prev, form);
    if (r?.fields) setV((old) => ({ ...old, ...r.fields }));
    return r;
  }, null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const err = (k: keyof JobFields) => (state?.field === k ? state.error?.text : undefined);
  return (
    <form action={formAction} className="form" data-testid={id} noValidate>
      {jobId && <input type="hidden" name="job_id" value={jobId} />}
      {customer && <input type="hidden" name="customer" value={customer} />}
      {customers && !customer && (
        <Field id={`${id}-customer`} label="Customer">
          <select id={`${id}-customer`} name="customer" required value={v.customer} onChange={set("customer")}>
            <option value="">Pick a customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field id={`${id}-title`} label="Job title" error={err("title")}>
        <input id={`${id}-title`} name="title" maxLength={200} placeholder="Chief Financial Officer" autoComplete="off" value={v.title} onChange={set("title")} aria-invalid={!!err("title")} />
      </Field>
      <Field id={`${id}-location`} label="Location" error={err("location")}>
        <input id={`${id}-location`} name="location" maxLength={200} placeholder="Dallas, TX" autoComplete="off" value={v.location} onChange={set("location")} aria-invalid={!!err("location")} />
      </Field>
      <div className="field-pair">
        <Field id={`${id}-pay-min`} label="Lowest pay" hint="US dollars a year" error={err("pay_min")}>
          <input id={`${id}-pay-min`} name="pay_min" inputMode="numeric" placeholder="120,000" autoComplete="off" value={v.pay_min} onChange={set("pay_min")} aria-invalid={!!err("pay_min")} />
        </Field>
        <Field id={`${id}-pay-max`} label="Highest pay" hint="US dollars a year" error={err("pay_max")}>
          <input id={`${id}-pay-max`} name="pay_max" inputMode="numeric" placeholder="150,000" autoComplete="off" value={v.pay_max} onChange={set("pay_max")} aria-invalid={!!err("pay_max")} />
        </Field>
      </div>
      <Field id={`${id}-description`} label="Description" hint="Up to 5,000 characters." error={err("description")}>
        <textarea id={`${id}-description`} name="description" maxLength={5000} value={v.description} onChange={set("description")} aria-invalid={!!err("description")} />
      </Field>
      <div>
        <button type="submit" className="button" disabled={pending}>
          {jobId ? <Save aria-hidden size={16} /> : <Plus aria-hidden size={16} />}
          {pending ? "Saving…" : jobId ? "Save draft" : "Create draft"}
        </button>
      </div>
      {!state?.field && <Result state={state} id={id} />}
    </form>
  );
}

/** Publish through the job board connector (test mode), or try again after a failure. */
export function PublishJobForm({ action, jobId, retry }: { action: Action; jobId: string; retry: boolean }) {
  const [asking, setAsking] = useState(false);
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <div className="form" data-testid="publish-job">
      {!asking ? (
        <div>
          <button type="button" className="button" onClick={() => setAsking(true)}>
            {retry ? <RotateCcw aria-hidden size={16} /> : <Upload aria-hidden size={16} />}
            {retry ? "Try again" : "Publish"}
          </button>
        </div>
      ) : (
        <form action={formAction} className="confirm-box confirm-box-send" data-testid="publish-confirm">
          <input type="hidden" name="job_id" value={jobId} />
          <input type="hidden" name="confirm" value="yes" />
          <p className="confirm-title">{retry ? "Try publishing again?" : "Publish this job?"}</p>
          <p className="muted small">
            Test mode: the job board connector posts nothing, so the job does not appear on LinkedIn. Once published, the job cannot be edited, only
            closed.
          </p>
          <label className="check">
            <input type="checkbox" name="fail_one" />
            <span>Test mode only: make this post fail on purpose, to see how Failed looks.</span>
          </label>
          <div className="button-row">
            <button type="submit" className="button" disabled={pending}>
              <FlaskConical aria-hidden size={16} />
              {pending ? "Publishing…" : "Yes, publish in test mode"}
            </button>
            <button type="button" className="button secondary" onClick={() => setAsking(false)} disabled={pending}>
              Not yet
            </button>
          </div>
        </form>
      )}
      <Result state={state} id="publish-job" />
    </div>
  );
}

export function CloseJobForm({ action, jobId }: { action: Action; jobId: string }) {
  const [asking, setAsking] = useState(false);
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <div className="form" data-testid="close-job">
      {!asking ? (
        <div>
          <button type="button" className="button danger" onClick={() => setAsking(true)}>
            <Archive aria-hidden size={16} />
            Close job
          </button>
        </div>
      ) : (
        <form action={formAction} className="confirm-box" data-testid="close-confirm">
          <input type="hidden" name="job_id" value={jobId} />
          <input type="hidden" name="confirm" value="yes" />
          <p className="confirm-title">Close this job?</p>
          <p className="muted small">Closed is final. The job cannot be edited or published again. It stays in the list and its history is kept.</p>
          <div className="button-row">
            <button type="submit" className="button danger" disabled={pending}>
              {pending ? "Closing…" : "Yes, close (final)"}
            </button>
            <button type="button" className="button secondary" onClick={() => setAsking(false)} disabled={pending}>
              Not yet
            </button>
          </div>
        </form>
      )}
      <Result state={state} id="close-job" />
    </div>
  );
}

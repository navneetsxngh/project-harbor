"use client";
// Staff settings forms. They only show state: the server action and the
// database check the role and the values again. A refused live mode shows
// the database's reason as it is.

import { Save } from "lucide-react";
import { useActionState, useState } from "react";
import type { SettingsState } from "@/lib/settings-actions";
import { Field, Notice } from "./ui";

type Action = (prev: SettingsState, form: FormData) => Promise<SettingsState>;

function Result({ state, id }: { state: SettingsState; id: string }) {
  if (state?.error)
    return (
      <Notice tone="error" title={state.error.title} role="alert" data-testid={`${id}-error`}>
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

export function CapForm({ action, current }: { action: Action; current: number }) {
  const [cap, setCap] = useState(String(current));
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form" data-testid="cap-form">
      <Field
        id="daily-cap"
        label="Daily cap: new contacts a day, all customers together"
        hint="Applies straight away. If it is below today's opens, new opens stop until midnight US Central time; reopening stays free."
      >
        <input id="daily-cap" name="cap" type="number" inputMode="numeric" min={1} step={1} required value={cap} onChange={(e) => setCap(e.target.value)} />
      </Field>
      <div>
        <button type="submit" className="button" disabled={pending}>
          <Save aria-hidden size={16} />
          {pending ? "Saving…" : "Save daily cap"}
        </button>
      </div>
      <Result state={state} id="cap-form" />
    </form>
  );
}

export function ConnectorForm({ action, name, label, mode }: { action: Action; name: string; label: string; mode: string }) {
  const [value, setValue] = useState(mode);
  const [state, formAction, pending] = useActionState(action, null);
  const id = `connector-${name}`;
  return (
    <form action={formAction} className="form" data-testid={id}>
      <input type="hidden" name="connector" value={name} />
      <Field id={`${id}-mode`} label={`${label} mode`}>
        <select id={`${id}-mode`} name="mode" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="test">Test: nothing leaves this machine</option>
          <option value="live">Live</option>
        </select>
      </Field>
      <div>
        <button type="submit" className="button secondary small" disabled={pending}>
          {pending ? "Saving…" : "Save mode"}
        </button>
      </div>
      <Result state={state} id={id} />
    </form>
  );
}

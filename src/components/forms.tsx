"use client";
// Small client forms around the server actions. They only show state; every
// check happens in the action on the server and again in the database.

import { Copy, UserPlus } from "lucide-react";
import { useActionState, useState } from "react";
import type { ActionState, InviteState } from "@/lib/auth/actions";
import { Field, Notice } from "./ui";

type InviteAction = (prev: InviteState, form: FormData) => Promise<InviteState>;
type PlainAction = (prev: ActionState, form: FormData) => Promise<ActionState>;

export function InviteForm({
  action,
  roles,
  emailHint,
  emailPlaceholder,
}: {
  action: InviteAction;
  roles: { value: string; label: string }[];
  emailHint: string;
  emailPlaceholder: string;
}) {
  // Controlled fields: React resets uncontrolled fields after every action, which
  // would wipe what the person typed when an invite is refused. Only a saved
  // invite clears the email.
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(roles[roles.length - 1]?.value ?? "");
  const [state, formAction, pending] = useActionState(async (prev: InviteState, form: FormData) => {
    const result = await action(prev, form);
    if (result?.link) setEmail("");
    return result;
  }, null);
  return (
    <div className="form">
      <form action={formAction} className="form" data-testid="invite-form">
        <div className="invite-row">
          <Field id="invite-email" label="Email" hint={emailHint}>
            <input
              id="invite-email"
              name="email"
              type="email"
              required
              placeholder={emailPlaceholder}
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field id="invite-role" label="Role">
            <select id="invite-role" name="role" value={role} onChange={(e) => setRole(e.target.value)}>
              {roles.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div>
          <button type="submit" className="button" disabled={pending}>
            <UserPlus aria-hidden size={16} />
            {pending ? "Inviting…" : "Invite"}
          </button>
        </div>
      </form>
      {state?.error && (
        <Notice tone="error" role="alert" data-testid="invite-error">
          <p>{state.error}</p>
        </Notice>
      )}
      {state?.link && <InviteLink email={state.email!} link={state.link} emailResult={state.emailResult} />}
    </div>
  );
}

function InviteLink({ email, link, emailResult }: { email: string; link: string; emailResult?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Notice tone="test" role="status" data-testid="invite-link" title="Invite saved. No email was sent.">
      {emailResult && (
        <p data-testid="invite-email-result">
          Invite email through the email connector: <strong>{emailResult}</strong>
        </p>
      )}
      <p>
        This is test mode, so nothing left this machine. Copy the sign-up link for <span className="mono">{email}</span> and
        send it to them yourself.
      </p>
      <div className="copy-row">
        <input readOnly value={link} aria-label="Sign-up link" onFocus={(e) => e.currentTarget.select()} />
        <button
          type="button"
          className="button secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(link);
            setCopied(true);
          }}
        >
          <Copy aria-hidden size={16} />
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="muted small">
        If they already have a Harbor login with this email, they sign in instead and accept the invite on their home page.
      </p>
    </Notice>
  );
}

export function RoleForm({
  action,
  userId,
  current,
  roles,
}: {
  action: PlainAction;
  userId: string;
  current: string;
  roles: { value: string; label: string }[];
}) {
  // Controlled, and the page keys this form by the saved role, so after a change
  // the dropdown shows the role the person really has now (never a stale one
  // that a second click would apply).
  const [role, setRole] = useState(current);
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="inline-form" data-testid={`role-form-${userId}`}>
      <input type="hidden" name="user_id" value={userId} />
      <select name="role" value={role} onChange={(e) => setRole(e.target.value)} aria-label="New role">
        {roles.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      <button type="submit" className="button secondary small" disabled={pending || role === current}>
        Change role
      </button>
      {state?.error && (
        <span className="inline-error" role="alert">
          {state.error}
        </span>
      )}
    </form>
  );
}

export function RevokeForm({ action, inviteId }: { action: PlainAction; inviteId: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="inline-form">
      <input type="hidden" name="invite_id" value={inviteId} />
      <button type="submit" className="button danger small" disabled={pending}>
        Revoke
      </button>
      {state?.error && (
        <span className="inline-error" role="alert">
          {state.error}
        </span>
      )}
    </form>
  );
}

export function AcceptInviteForm({ action, label }: { action: PlainAction; label: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="form">
      <div>
        <button type="submit" className="button" disabled={pending}>
          {pending ? "Joining…" : label}
        </button>
      </div>
      {state?.error && (
        <Notice tone="error" role="alert">
          <p>{state.error}</p>
        </Notice>
      )}
    </form>
  );
}

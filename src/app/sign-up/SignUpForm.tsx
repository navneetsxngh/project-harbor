"use client";
// Sign-up goes straight from the browser to Supabase Auth; our server never
// sees the password. The pre-check only explains a refusal early: the database
// hook refuses the same emails even if this form is skipped.
//
// The password must never reach a URL. If this page is not interactive yet (or
// its scripts were blocked), a plain HTML form would submit its fields as a GET
// query string. So: the inputs have no `name` (a native submit sends nothing),
// the form uses POST, and the button stays disabled until React has hydrated.

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Field, Notice } from "@/components/ui";
import { signupRefusal } from "@/lib/auth/messages";
import { createClient } from "@/lib/supabase/browser";
import { useHydrated } from "@/lib/use-hydrated";

export function SignUpForm({ initialEmail, mailCatcherUrl }: { initialEmail: string; mailCatcherUrl: string }) {
  const hydrated = useHydrated();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [companyName, setCompanyName] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const invited = initialEmail !== "";

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || pending) return;
    setError(null);
    setEmailError(null);
    setPending(true);
    const address = email.trim().toLowerCase();
    const supabase = createClient();

    try {
      const { data: check, error: checkError } = await supabase.rpc("check_signup_email", { p_email: address });
      if (checkError) throw checkError;
      const refusal = signupRefusal(String(check));
      if (refusal) {
        setEmailError(refusal);
        return;
      }

      const { error: signUpError } = await supabase.auth.signUp({
        email: address,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/confirm`,
          data: { full_name: fullName.trim(), company_name: companyName.trim() },
        },
      });
      if (signUpError) {
        setError(signUpError.message);
        return;
      }
      setSentTo(address);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-up did not go through. Try again.");
    } finally {
      setPending(false);
    }
  }

  if (sentTo) {
    return (
      <div className="form" data-testid="check-mail">
        <h2>Confirm your email</h2>
        <Notice tone="test" title="Test mode: no real email was sent.">
          <p>
            We sent a confirmation link to <span className="mono">{sentTo}</span>. It is waiting in the local mail catcher.
          </p>
        </Notice>
        <a className="button block" href={mailCatcherUrl} target="_blank" rel="noreferrer">
          <ExternalLink aria-hidden size={16} />
          Open the mail catcher
        </a>
        <p className="muted small">
          Click the link in the email, in this browser. Then you can <Link href="/sign-in">sign in</Link>.
        </p>
      </div>
    );
  }

  return (
    <form className="form" method="post" onSubmit={onSubmit} data-testid="sign-up-form">
      <div className="title-block">
        <h2>Create your account</h2>
        {invited && <p className="muted small">You were invited. Use this email to join your company.</p>}
      </div>
      <Field id="full_name" label="Your name">
        <input id="full_name" autoComplete="name" maxLength={200} value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </Field>
      <Field id="email" label="Work email" error={emailError}>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? "email-error" : undefined}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      {!invited && (
        <Field id="company_name" label="Company name" hint="Used only if you are the first person from your company. Your email domain becomes the company domain.">
          <input
            id="company_name"
            autoComplete="organization"
            maxLength={200}
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
          />
        </Field>
      )}
      <Field id="password" label="Password" hint="At least 8 characters.">
        <input
          id="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error && (
        <Notice tone="error" role="alert">
          <p>{error}</p>
        </Notice>
      )}
      <button type="submit" className="button block" disabled={!hydrated || pending}>
        {!hydrated ? "Loading…" : pending ? "Creating account…" : "Create account"}
      </button>
      <p className="muted small">
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </form>
  );
}

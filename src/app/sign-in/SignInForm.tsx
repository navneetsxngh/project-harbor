"use client";
// Sign-in goes straight from the browser to Supabase Auth.
//
// The password must never reach a URL. If this page is not interactive yet (or
// its scripts were blocked), a plain HTML form would submit its fields as a GET
// query string. So: the inputs have no `name` (a native submit sends nothing),
// the form uses POST, and the button stays disabled until React has hydrated.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { useHydrated } from "@/lib/use-hydrated";

export function SignInForm({ notice, mailCatcherUrl }: { notice: string | null; mailCatcherUrl: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated || pending) return;
    setError(null);
    setUnconfirmed(false);
    setPending(true);
    const { error: signInError } = await createClient().auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    setPending(false);
    if (signInError) {
      if (/not confirmed/i.test(signInError.message)) {
        setUnconfirmed(true);
      } else {
        setError("Email or password is wrong.");
      }
      return;
    }
    router.replace("/home");
    router.refresh();
  }

  return (
    <form className="form" method="post" onSubmit={onSubmit} data-testid="sign-in-form">
      <h2>Sign in</h2>
      {notice && (
        <p className="notice ok" role="status">
          {notice}
        </p>
      )}
      <div className="field">
        <label htmlFor="email">Work email</label>
        <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {unconfirmed && (
        <div className="notice test" role="alert">
          <p>
            <strong>Please confirm your email first.</strong> Test mode: the confirmation email is in the local mail
            catcher, not a real inbox.
          </p>
          <p>
            <a href={mailCatcherUrl} target="_blank" rel="noreferrer">
              Open the mail catcher
            </a>
          </p>
        </div>
      )}
      <div>
        <button type="submit" className="button" disabled={!hydrated || pending}>
          {!hydrated ? "Loading…" : pending ? "Signing in…" : "Sign in"}
        </button>
      </div>
      <p className="muted">
        New here? <Link href="/sign-up">Create an account</Link>
      </p>
    </form>
  );
}

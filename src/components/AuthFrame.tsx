import Link from "next/link";
import type { ReactNode } from "react";

// Dark side panel with the rules that decide who gets in, then the form card.
// On phones the side panel sits on top.
export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth">
      <aside className="auth-side">
        <Link href="/" className="brand">
          Harbor
        </Link>
        <h1>{title}</h1>
        <ul className="auth-rules">
          <li>Sign up with your work email. Gmail, Outlook, Yahoo and other free mail addresses are not accepted.</li>
          <li>One company per email domain. If your company is already here, ask its Owner for an invite.</li>
          <li>Invited colleagues join with the role their Owner or Admin picked.</li>
          <li>Staff accounts are invite-only, from a Staff admin.</li>
        </ul>
      </aside>
      <main className="auth-main">
        <div className="auth-card">{children}</div>
      </main>
    </div>
  );
}

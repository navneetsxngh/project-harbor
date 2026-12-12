import Link from "next/link";
import type { ReactNode } from "react";
import { type Access, canEnter, roleLabel } from "@/lib/auth/access";
import { signOut } from "@/lib/auth/actions";

type SignedIn = Exclude<Access, { kind: "signed_out" }>;

export function AppShell({ access, current, children }: { access: SignedIn; current: string; children: ReactNode }) {
  const links = [
    { href: "/home", label: "Home", show: true },
    { href: "/team", label: "Team", show: canEnter(access, "team") },
    { href: "/staff/accounts", label: "Staff accounts", show: canEnter(access, "staff_accounts") },
  ].filter((l) => l.show);

  const name = access.kind === "member" || access.kind === "staff" ? access.fullName ?? access.email : access.email;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link href="/home" className="brand">
            Harbor
          </Link>
          <nav className="nav" aria-label="Main">
            {links.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="whoami">
            <span>
              {name}
              {access.kind === "member" && <span className="muted"> · {access.companyName}</span>}
            </span>
            {access.kind === "member" && <span className="role">{roleLabel(access.role)}</span>}
            {access.kind === "staff" && <span className="role staff">{roleLabel(access.role)}</span>}
            <form action={signOut}>
              <button type="submit" className="button secondary small">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="page">{children}</main>
    </>
  );
}

export function NotAllowed({ what }: { what: string }) {
  return (
    <section className="panel">
      <h1>Not available for your role</h1>
      <p className="muted">{what}</p>
      <p>
        <Link href="/home">Back to home</Link>
      </p>
    </section>
  );
}

import { House, LogOut, Search, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { type Access, canEnter } from "@/lib/auth/access";
import { signOut } from "@/lib/auth/actions";
import { Panel, RoleBadge } from "./ui";

type SignedIn = Exclude<Access, { kind: "signed_out" }>;

// Only pages that exist are linked. Campaigns, requests and usage join this
// list when their steps are built.
function navFor(access: SignedIn) {
  return [
    { href: "/home", label: "Home", icon: House, show: true },
    { href: "/search", label: "Search people", icon: Search, show: canEnter(access, "search") },
    { href: "/team", label: "Team", icon: Users, show: canEnter(access, "team") },
    { href: "/staff/accounts", label: "Staff accounts", icon: ShieldCheck, show: canEnter(access, "staff_accounts") },
  ].filter((l) => l.show);
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function AppShell({ access, current, children }: { access: SignedIn; current: string; children: ReactNode }) {
  const name = access.kind === "member" || access.kind === "staff" ? access.fullName ?? access.email : access.email;
  const company = access.kind === "member" ? access.companyName : access.kind === "staff" ? "Harbor staff" : "No company yet";

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-brand">
          <Link href="/home" className="brand">
            Harbor
          </Link>
        </div>
        <nav className="nav" aria-label="Main">
          {navFor(access).map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={current === href ? "page" : undefined}>
              <Icon aria-hidden size={18} />
              {label}
            </Link>
          ))}
        </nav>
        <div className="whoami">
          <div className="whoami-person">
            <span className="avatar" aria-hidden>
              {initials(name)}
            </span>
            <span className="whoami-text">
              <span className="whoami-name">{name}</span>
              <span className="whoami-company">{company}</span>
              {(access.kind === "member" || access.kind === "staff") && <RoleBadge role={access.role} />}
            </span>
          </div>
          <form action={signOut}>
            <button type="submit" className="button small signout">
              <LogOut aria-hidden size={16} />
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}

export function NotAllowed({ what }: { what: string }) {
  return (
    <Panel title="Not available for your role">
      <p className="muted">{what}</p>
      <p>
        <Link href="/home">Back to home</Link>
      </p>
    </Panel>
  );
}

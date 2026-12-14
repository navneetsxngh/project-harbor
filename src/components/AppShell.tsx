import { Briefcase, Building2, Gauge, House, Inbox, LayoutDashboard, LogOut, Megaphone, Receipt, Search, Settings, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { type Access, canEnter } from "@/lib/auth/access";
import { signOut } from "@/lib/auth/actions";
import { createClient } from "@/lib/supabase/server";
import { Panel, RoleBadge } from "./ui";

type SignedIn = Exclude<Access, { kind: "signed_out" }>;

// Only pages that exist are linked.
function navFor(access: SignedIn) {
  return [
    { href: "/home", label: "Home", icon: House, show: true },
    { href: "/staff", label: "Overview", icon: LayoutDashboard, show: canEnter(access, "staff_console") },
    { href: "/staff/customers", label: "Customers", icon: Building2, show: canEnter(access, "staff_console") },
    { href: "/requests", label: "Requests", icon: Inbox, show: canEnter(access, "requests") },
    { href: "/search", label: "Search people", icon: Search, show: canEnter(access, "search") },
    { href: "/campaigns", label: "Campaigns", icon: Megaphone, show: canEnter(access, "campaigns") },
    { href: "/jobs", label: "Jobs", icon: Briefcase, show: canEnter(access, "jobs") },
    { href: "/usage", label: "Usage", icon: Gauge, show: canEnter(access, "usage") },
    { href: "/team", label: "Team", icon: Users, show: canEnter(access, "team") },
    { href: "/staff/charges", label: "Charges", icon: Receipt, show: canEnter(access, "staff_charges") },
    { href: "/staff/accounts", label: "Staff accounts", icon: ShieldCheck, show: canEnter(access, "staff_accounts") },
    { href: "/staff/settings", label: "Settings", icon: Settings, show: canEnter(access, "staff_settings") },
  ].filter((l) => l.show);
}

function initials(name: string): string {
  const parts = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/**
 * Records left this month, for the Owner and Admins only (design/README.md).
 * Read from public.company_usage, the same numbers as the usage page.
 */
async function RecordsMeter({ access }: { access: SignedIn }) {
  if (!canEnter(access, "usage")) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("company_usage");
  const u = (data as { used: number; included: number; records_left: number }[] | null)?.[0];
  if (error || !u) return null;
  const pct = Math.min(100, Math.round((u.used / Math.max(u.included, 1)) * 100));
  return (
    <Link href="/usage" className="meter" data-testid="records-meter">
      <span className="meter-text">
        <span>Records left</span>
        <span className="mono">
          {u.records_left} of {u.included}
        </span>
      </span>
      <span className="meter-bar" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
    </Link>
  );
}

export async function AppShell({ access, current, children }: { access: SignedIn; current: string; children: ReactNode }) {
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
        <RecordsMeter access={access} />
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

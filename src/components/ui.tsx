// Small shared parts from design/README.md. Server-safe: no hooks, no state.
// Colour never carries meaning alone, so every badge and notice has words.

import type { LucideIcon } from "lucide-react";
import { CircleAlert, CircleCheck, FlaskConical, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { roleLabel } from "@/lib/auth/access";

export type Tone = "neutral" | "accent" | "success" | "danger" | "warn" | "ink";

export function Badge({
  tone = "neutral",
  icon: Icon,
  className = "",
  children,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={`badge badge-${tone} ${className}`.trim()}>
      {Icon && <Icon aria-hidden size={12} strokeWidth={2.25} />}
      {children}
    </span>
  );
}

const STAFF_ROLES = new Set(["staff_admin", "operator"]);

/** A role as a badge. The `role` class is what pages and tests look for. */
export function RoleBadge({ role }: { role: string }) {
  return (
    <Badge tone={STAFF_ROLES.has(role) ? "ink" : "accent"} className="role">
      {roleLabel(role)}
    </Badge>
  );
}

export function Panel({
  title,
  aside,
  className = "",
  children,
  ...rest
}: {
  title?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <section className={`panel ${className}`.trim()} {...rest}>
      {(title || aside) && (
        <div className="panel-head">
          {title && <h2>{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHead({
  eyebrow,
  title,
  lead,
  aside,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {aside && <div className="page-head-aside">{aside}</div>}
    </header>
  );
}

const NOTICE_ICONS: Record<string, LucideIcon> = {
  success: CircleCheck,
  error: CircleAlert,
  warn: TriangleAlert,
  test: FlaskConical,
};

/**
 * success / error / warn: a tinted box. test: white with a heavy ink edge,
 * for anything that would normally leave the machine ("no email was sent").
 */
export function Notice({
  tone,
  title,
  children,
  role,
  className = "",
  ...rest
}: {
  tone: "success" | "error" | "warn" | "test";
  title?: ReactNode;
  children?: ReactNode;
  role?: "alert" | "status";
  className?: string;
  "data-testid"?: string;
}) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div className={`notice notice-${tone} ${className}`.trim()} role={role} {...rest}>
      <Icon aria-hidden size={18} className="notice-icon" />
      <div className="notice-body">
        {title && <p className="notice-title">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** Label above, hint or error below. The control itself is passed as children. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={`field${error ? " field-error" : ""}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <span className="hint hint-error" id={`${id}-error`} role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="hint">{hint}</span>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon aria-hidden size={20} />
      <p className="empty-title">{title}</p>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}

import { describeLog, formatWhen } from "@/lib/log-text";
import { Badge } from "./ui";

export type LogRow = {
  id: number;
  created_at: string;
  actor_name: string | null;
  actor_is_staff?: boolean;
  /** Staff pages only: rows the customer never sees are marked. */
  customer_visible?: boolean;
  action: string;
  details: Record<string, unknown>;
};

/** Activity log rows: when (Central time), what, and who. Staff actions say so. */
export function ActivityLog({ rows }: { rows: LogRow[] }) {
  return (
    <ul className="list-plain log">
      {rows.map((row) => (
        <li key={row.id}>
          <time dateTime={row.created_at}>{formatWhen(row.created_at)}</time>
          <span>
            {describeLog(row.action, row.details)}
            <span className="by">
              by {row.actor_name ?? "unknown"}
              {row.actor_is_staff && <Badge tone="ink">Harbor staff</Badge>}
              {row.customer_visible === false && <Badge tone="warn">Staff only</Badge>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

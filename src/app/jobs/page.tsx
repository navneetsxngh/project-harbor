import { Briefcase } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { JobForm } from "@/components/job-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { canWriteJobs } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { createJob } from "@/lib/job-actions";
import { formatPay, type JobStatus, jobStatusBadge } from "@/lib/jobs";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// Jobs (F6). Customers see their company's jobs (Hiring managers only view)
// and create new ones. Staff see every customer's jobs and create one for a
// customer. Row-level security decides what is read.

type Row = {
  id: string;
  title: string;
  location: string;
  pay_min: number;
  pay_max: number;
  status: JobStatus;
  updated_at: string;
  company: { name: string } | null;
  // One post per job: PostgREST may return it as an object or a one-item list.
  post: { status: string } | { status: string }[] | null;
};

export default async function JobsPage() {
  const { access, allowed } = await requireSignedIn("jobs");
  if (!allowed) {
    return (
      <AppShell access={access} current="/jobs">
        <NotAllowed what="Join a company to see its jobs." />
      </AppShell>
    );
  }
  const staff = access.kind === "staff";
  const write = canWriteJobs(access);
  const supabase = await createClient();
  const [{ data }, customers] = await Promise.all([
    supabase
      .from("jobs")
      .select("id, title, location, pay_min, pay_max, status, updated_at, company:companies(name), post:job_board_posts(status)")
      .order("updated_at", { ascending: false })
      .limit(200),
    staff ? supabase.from("companies").select("id, name").order("name") : Promise.resolve({ data: null }),
  ]);
  const rows = (data ?? []) as unknown as Row[];

  const list = (
    <Panel title={staff ? "Every customer's jobs" : "Your company's jobs"} data-testid="jobs-panel">
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table className="table" data-testid="jobs">
            <thead>
              <tr>
                <th>Job</th>
                {staff && <th>Customer</th>}
                <th>Pay</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => {
                const b = jobStatusBadge(j.status);
                const post = Array.isArray(j.post) ? j.post[0] : j.post;
                const failed = j.status === "draft" && post?.status === "failed";
                return (
                  <tr key={j.id} data-testid="job-row">
                    <td className="name">
                      <Link href={`/jobs/${j.id}`}>{j.title}</Link>
                      <br />
                      <span className="muted small">
                        {j.location} · {formatWhen(j.updated_at)}
                      </span>
                    </td>
                    {staff && <td data-label="Customer">{j.company?.name}</td>}
                    <td className="mono" data-label="Pay">
                      {formatPay(j.pay_min, j.pay_max)}
                    </td>
                    <td data-label="Status">
                      <Badge tone={b.tone} icon={b.icon}>
                        {b.label}
                      </Badge>
                      {failed && (
                        <>
                          {" "}
                          <Badge tone="danger">Publish failed</Badge>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={Briefcase} title="No jobs yet">
          {staff
            ? "When a customer or staff creates a job, it shows here."
            : write
              ? "Create a draft, check it, then publish it through the job board connector (test mode)."
              : "When someone in your company creates a job, it shows here."}
        </EmptyState>
      )}
    </Panel>
  );

  return (
    <AppShell access={access} current="/jobs">
      <PageHead
        eyebrow={staff ? "Harbor staff · Jobs" : `${access.kind === "member" ? access.companyName : ""} · Jobs`}
        title="Jobs"
        lead={
          staff
            ? "Every customer's jobs. Create one for a customer here or from their workspace. Everything you do is logged on the customer as Harbor staff."
            : "Write a job as a draft, then publish it. Publishing goes through the job board connector in test mode: nothing is posted to LinkedIn."
        }
      />
      <Notice tone="test" title="Test mode" data-testid="jobs-test-mode">
        <p>The job board connector only has a test mode. Publishing posts nothing to LinkedIn or any other job board.</p>
      </Notice>
      {write ? (
        <div className="columns-wide-narrow">
          {list}
          <Panel title={staff ? "Create a job for a customer" : "New job"}>
            <JobForm action={createJob} customers={staff ? ((customers.data ?? []) as { id: string; name: string }[]) : undefined} />
          </Panel>
        </div>
      ) : (
        <>
          {list}
          <p className="muted small" data-testid="view-only">
            Hiring managers can see jobs. To create, publish or close one, ask your Owner, an Admin or a Recruiter.
          </p>
        </>
      )}
    </AppShell>
  );
}

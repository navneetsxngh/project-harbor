import { FileQuestion } from "lucide-react";
import Link from "next/link";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { CloseJobForm, JobForm, PublishJobForm } from "@/components/job-forms";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { canWriteJobs } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { isUuid } from "@/lib/contacts";
import { closeJob, publishJob, updateJob } from "@/lib/job-actions";
import {
  formatPay,
  type JobEventKind,
  jobEventText,
  type JobStatus,
  jobStatusBadge,
  type PostStatus,
  postBadge,
  publishOutcome,
  type PublishOutcome,
} from "@/lib/jobs";
import { formatWhen } from "@/lib/log-text";
import { createClient } from "@/lib/supabase/server";

// One job (F6): what it says, where it stands with the job board connector
// (test mode only), and its history for every member of the company, with
// Harbor staff marked. Row-level security decides what can be read. No page
// says a job is live, and there is no link to LinkedIn: nothing is posted.

type Job = {
  id: string;
  title: string;
  location: string;
  pay_min: number;
  pay_max: number;
  description: string;
  status: JobStatus;
  created_at: string;
  published_at: string | null;
  closed_at: string | null;
  company: { name: string } | null;
};
type Post = { status: PostStatus; mode: string; attempts: number; error: string | null; claimed_at: string | null; finished_at: string | null };
type Event = { id: number; kind: JobEventKind; details: Record<string, unknown>; actor_name: string | null; actor_is_staff: boolean; created_at: string };

const OUTCOMES: PublishOutcome[] = ["published", "already_published", "in_progress", "failed"];

export default async function JobPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { access, allowed } = await requireSignedIn("jobs");
  if (!allowed) {
    return (
      <AppShell access={access} current="/jobs">
        <NotAllowed what="Join a company to see its jobs." />
      </AppShell>
    );
  }
  const { id } = await params;
  const sp = await searchParams;
  const write = canWriteJobs(access);
  const supabase = await createClient();

  let job: Job | null = null;
  let post: Post | null = null;
  let events: Event[] = [];
  if (isUuid(id)) {
    const [j, p, e] = await Promise.all([
      supabase
        .from("jobs")
        .select("id, title, location, pay_min, pay_max, description, status, created_at, published_at, closed_at, company:companies(name)")
        .eq("id", id)
        .maybeSingle(),
      supabase.from("job_board_posts").select("status, mode, attempts, error, claimed_at, finished_at").eq("job_id", id).maybeSingle(),
      supabase.from("job_events").select("id, kind, details, actor_name, actor_is_staff, created_at").eq("job_id", id).order("created_at").order("id"),
    ]);
    job = (j.data as unknown as Job | null) ?? null;
    post = (p.data as Post | null) ?? null;
    events = (e.data ?? []) as Event[];
  }

  if (!job) {
    return (
      <AppShell access={access} current="/jobs">
        <PageHead eyebrow="Jobs" title="Job" />
        <Panel>
          <EmptyState icon={FileQuestion} title="This job is not available">
            It does not exist, or it belongs to another company.
          </EmptyState>
          <p>
            <Link href="/jobs">Back to jobs</Link>
          </p>
        </Panel>
      </AppShell>
    );
  }

  const badge = jobStatusBadge(job.status);
  const pBadge = job.status === "draft" ? postBadge(post) : null;
  const sending = post?.status === "sending";
  const outcome = typeof sp.publish === "string" && (OUTCOMES as string[]).includes(sp.publish) ? (sp.publish as PublishOutcome) : null;
  const outcomeText = outcome ? publishOutcome(outcome, post?.error ?? undefined) : null;

  return (
    <AppShell access={access} current="/jobs">
      <PageHead
        eyebrow={`${job.company?.name ?? ""} · Job`}
        title={job.title}
        lead={`${job.location} · ${formatPay(job.pay_min, job.pay_max)}`}
        aside={
          <Badge tone={badge.tone} icon={badge.icon}>
            <span data-testid="job-status">{badge.label}</span>
          </Badge>
        }
      />

      {sp.created !== undefined && (
        <Notice tone="success" role="status" data-testid="job-created">
          <p>Draft created. Check it, then publish it when it is ready.</p>
        </Notice>
      )}
      {outcomeText && (
        <Notice tone={outcomeText.ok ? "test" : outcome === "in_progress" ? "warn" : "error"} title={outcomeText.title} role="status" data-testid="publish-outcome">
          <p>{outcomeText.text}</p>
        </Notice>
      )}
      {sp.closed !== undefined && (
        <Notice tone="success" role="status" data-testid="job-closed">
          <p>{sp.closed === "already" ? "This job was already closed. Nothing changed." : "Job closed. It cannot be edited or published again."}</p>
        </Notice>
      )}

      <div className="columns-wide-narrow">
        <div className="stack">
          <Panel title="Job" data-testid="job-facts">
            <dl className="facts">
              <dt>Title</dt>
              <dd>{job.title}</dd>
              <dt>Location</dt>
              <dd>{job.location}</dd>
              <dt>Pay</dt>
              <dd className="mono" data-testid="job-pay">
                {formatPay(job.pay_min, job.pay_max)}
              </dd>
              <dt>Description</dt>
              <dd>
                <p className="job-description">{job.description}</p>
              </dd>
            </dl>
          </Panel>

          {write && job.status === "draft" && !sending && (
            <Panel title="Edit the draft">
              <JobForm
                action={updateJob}
                jobId={job.id}
                job={{
                  title: job.title,
                  location: job.location,
                  pay_min: job.pay_min.toLocaleString("en-US"),
                  pay_max: job.pay_max.toLocaleString("en-US"),
                  description: job.description,
                }}
              />
            </Panel>
          )}

          <Panel title="History" data-testid="job-history">
            <ul className="list-plain timeline">
              {events.map((e) => (
                <li key={e.id} className="event" data-testid={`job-event-${e.kind}`}>
                  <div className="msg-head">
                    <span className="name">{e.actor_name ?? "unknown"}</span>
                    {e.actor_is_staff && <Badge tone="ink">Harbor staff</Badge>}
                    <time dateTime={e.created_at}>{formatWhen(e.created_at)}</time>
                  </div>
                  <p className="event-text">{jobEventText(e.kind, e.details)}</p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>

        <div className="stack">
          <Panel title="Job board" data-testid="job-board">
            {job.status === "published" ? (
              <>
                <p>
                  <Badge tone={badge.tone} icon={badge.icon}>
                    {badge.label}
                  </Badge>
                </p>
                <p className="muted small">
                  The job board connector ran in test mode{job.published_at ? ` on ${formatWhen(job.published_at)}` : ""}. Nothing was posted, so there is
                  nothing to open on LinkedIn.
                </p>
              </>
            ) : job.status === "closed" ? (
              <p className="muted">
                Closed{job.closed_at ? ` on ${formatWhen(job.closed_at)}` : ""}. Closed is final: the job cannot be edited or published again.
              </p>
            ) : (
              <>
                {pBadge && (
                  <p>
                    <Badge tone={pBadge.tone} icon={pBadge.icon}>
                      <span data-testid="post-status">{pBadge.label}</span>
                    </Badge>
                  </p>
                )}
                {post?.status === "failed" && (
                  <p className="small" data-testid="post-error">
                    {post.error} <span className="muted">(tries so far: {post.attempts})</span>
                  </p>
                )}
                {sending ? (
                  <p className="muted small">Someone is publishing this job right now. Reload the page in a moment.</p>
                ) : write ? (
                  <PublishJobForm action={publishJob} jobId={job.id} retry={post?.status === "failed"} />
                ) : (
                  <p className="muted small">Not published yet.</p>
                )}
              </>
            )}
            <p className="muted small">Test mode only: nothing is posted to LinkedIn or any other job board.</p>
          </Panel>

          {write && job.status !== "closed" && !sending && (
            <Panel title="Close">
              <CloseJobForm action={closeJob} jobId={job.id} />
            </Panel>
          )}
          {!write && (
            <p className="muted small" data-testid="view-only">
              Hiring managers can see jobs. To change one, ask your Owner, an Admin or a Recruiter.
            </p>
          )}
          <p className="muted small">
            <Link href="/jobs">Back to jobs</Link>
          </p>
        </div>
      </div>
    </AppShell>
  );
}

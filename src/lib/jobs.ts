// Words and checks for jobs (F6, DECISIONS.md "Jobs: how it is built"). The
// database decides every rule (public.create_job, public.publish_job, ...);
// this checks the form first and turns answers into text. Nothing here says
// a job is live or was posted to LinkedIn: only test mode exists.
import type { LucideIcon } from "lucide-react";
import { Archive, CircleCheck, CircleDot, CircleX, FilePen } from "lucide-react";
import type { Tone } from "@/components/ui";

export type JobStatus = "draft" | "published" | "closed";
export type PostStatus = "sending" | "posted" | "failed";
export type JobEventKind = "created" | "updated" | "publish_failed" | "published" | "closed";

export const PUBLISHED_TEST_LABEL = "Published · test mode, not posted to LinkedIn";

type BadgeSpec = { tone: Tone; label: string; icon: LucideIcon };

export function jobStatusBadge(status: JobStatus): BadgeSpec {
  switch (status) {
    case "published":
      return { tone: "success", label: PUBLISHED_TEST_LABEL, icon: CircleCheck };
    case "closed":
      return { tone: "neutral", label: "Closed", icon: Archive };
    default:
      return { tone: "neutral", label: "Draft", icon: FilePen };
  }
}

/** The job board post, when there is one. */
export function postBadge(post: { status: PostStatus; error: string | null; attempts: number } | null): BadgeSpec | null {
  if (!post) return null;
  switch (post.status) {
    case "posted":
      return { tone: "success", label: PUBLISHED_TEST_LABEL, icon: CircleCheck };
    case "failed":
      return { tone: "danger", label: "Publish failed", icon: CircleX };
    default:
      return { tone: "accent", label: "Being published", icon: CircleDot };
  }
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** Yearly pay in whole US dollars. */
export function formatPay(min: number, max: number): string {
  return min === max ? `${dollars.format(min)} a year` : `${dollars.format(min)} – ${dollars.format(max)} a year`;
}

export type JobFields = { title: string; location: string; pay_min: string; pay_max: string; description: string };
export type JobValues = { title: string; location: string; payMin: number; payMax: number; description: string };
export type ParsedJob = { ok: true; values: JobValues } | { ok: false; field: keyof JobFields; message: string };

const PAY_MESSAGE = "Pay must be whole US dollars a year, from 0 to 10,000,000.";

function parseDollars(raw: string): number | null {
  const cleaned = raw.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,8}$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return n <= 10_000_000 ? n : null;
}

/** The same checks as private.job_fields_check, with the same words. */
export function parseJobForm(f: JobFields): ParsedJob {
  const title = f.title.trim();
  const location = f.location.trim();
  const description = f.description.trim();
  if (title.length < 1 || title.length > 200) return { ok: false, field: "title", message: "Write the job title (1 to 200 characters)." };
  if (location.length < 1 || location.length > 200) return { ok: false, field: "location", message: "Write the location (1 to 200 characters)." };
  const payMin = parseDollars(f.pay_min);
  if (payMin === null) return { ok: false, field: "pay_min", message: PAY_MESSAGE };
  const payMax = parseDollars(f.pay_max);
  if (payMax === null) return { ok: false, field: "pay_max", message: PAY_MESSAGE };
  if (payMin > payMax) return { ok: false, field: "pay_min", message: "The lowest pay cannot be above the highest pay." };
  if (description.length < 1 || description.length > 5000) {
    return { ok: false, field: "description", message: "Write a description (1 to 5,000 characters)." };
  }
  return { ok: true, values: { title, location, payMin, payMax, description } };
}

export type PublishOutcome = "published" | "already_published" | "in_progress" | "failed";

export function publishOutcome(outcome: PublishOutcome, error?: string): { ok: boolean; title: string; text: string } {
  switch (outcome) {
    case "published":
      return { ok: true, title: PUBLISHED_TEST_LABEL, text: "The job went through the job board connector in test mode. It was not posted to LinkedIn." };
    case "already_published":
      return { ok: true, title: "Already published", text: "This job was already published in test mode. Nothing was sent again." };
    case "in_progress":
      return { ok: false, title: "Already being published", text: "Someone is publishing this job right now. Nothing was sent twice. Reload the page in a moment." };
    case "failed":
      return {
        ok: false,
        title: "Publishing failed",
        text: `${error || "The job board connector reported a failure."} The job is still a draft. You can try again.`,
      };
  }
}

const FIELD_LABELS: Record<string, string> = {
  title: "title",
  location: "location",
  pay_min: "lowest pay",
  pay_max: "highest pay",
  description: "description",
};

function changedFields(details: Record<string, unknown>): string {
  const after = details.new && typeof details.new === "object" ? Object.keys(details.new as object) : [];
  return after.map((k) => FIELD_LABELS[k] ?? k).join(", ");
}

/** One line in a job's own history. */
export function jobEventText(kind: JobEventKind | string, details: Record<string, unknown>): string {
  switch (kind) {
    case "created":
      return "Created the job as a draft";
    case "updated":
      return `Edited the draft: ${changedFields(details)}`;
    case "publish_failed":
      return `Publishing failed: ${String(details.error ?? "the job board connector reported a failure.")}`;
    case "published":
      return PUBLISHED_TEST_LABEL;
    case "closed":
      return "Closed the job";
    default:
      return kind;
  }
}

/** Activity log sentences for job.* actions. */
export function jobLogText(action: string, details: Record<string, unknown>): string | null {
  const title = String(details.title ?? "");
  switch (action) {
    case "job.created":
      return `Created the job ${title}`;
    case "job.updated":
      return `Edited the job ${title}: ${changedFields(details)}`;
    case "job.published":
      return `Published the job ${title} · test mode, not posted to LinkedIn`;
    case "job.publish_failed":
      return `Publishing the job ${title} failed: ${String(details.error ?? "")}`;
    case "job.closed":
      return `Closed the job ${title}`;
    default:
      return null;
  }
}

export function jobErrorMessage(code: string | undefined, message: string | undefined): string {
  switch (code) {
    case "P0001":
    case "P0002":
    case "22023":
      return message ?? "That did not work.";
    case "42501":
      return "Your role cannot change jobs. Hiring managers can only view them.";
    default:
      return "That did not work. Reload the page and try again.";
  }
}

import { Ban, ChevronLeft, ChevronRight, SearchX, UserSearch } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { SearchForm } from "@/components/SearchForm";
import { Badge, EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import { requireSignedIn } from "@/lib/auth/session";
import { pageHref, readSearch, type SearchQuery } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

// People search (F3). Everything runs as the signed-in user: the database
// function public.search_people checks the role again, applies row-level
// security, and returns only safe columns. Search never shows an email or a
// phone number. Opening a contact is step 4, so there is no open button here.

type Person = {
  id: string;
  first_name: string;
  last_name: string;
  title: string | null;
  company_name: string | null;
  city: string | null;
  state: string | null;
  on_dnc: boolean;
  total_count: number;
  page: number;
  page_size: number;
};

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { access, allowed } = await requireSignedIn("search");
  if (!allowed) {
    return (
      <AppShell access={access} current="/search">
        <NotAllowed what="Hiring managers can see their company's requests and jobs, but cannot search people." />
      </AppShell>
    );
  }

  const q = readSearch(await searchParams);
  const supabase = await createClient();
  const states = await supabase.rpc("search_states");
  const stateList = (states.data as string[] | null) ?? [];
  const key = `${q.title}|${q.city}|${q.state}|${q.page}`;

  return (
    <AppShell access={access} current="/search">
      <PageHead
        eyebrow={access.kind === "member" ? `${access.companyName} · People search` : "Harbor staff · People search"}
        title="Find people"
        lead="Search by job title, city and state. Results show name, title, company and location. Email and phone numbers are never shown in search."
      />

      <Panel className="search-panel">
        <SearchForm key={key} initial={q} states={stateList} />
        {states.error && (
          <p className="hint hint-error" role="alert">
            The state list could not be loaded. You can still search by job title and city.
          </p>
        )}
      </Panel>

      {q.asked ? (
        <Suspense key={key} fallback={<ResultsLoading />}>
          <Results q={q} />
        </Suspense>
      ) : (
        <Panel data-testid="search-start">
          <EmptyState icon={UserSearch} title="Start with a job title, city or state">
            Try &ldquo;CFO&rdquo; in Dallas, TX. Short and long titles find each other, so CFO also finds Chief Financial Officer.
          </EmptyState>
        </Panel>
      )}
    </AppShell>
  );
}

function ResultsLoading() {
  return (
    <section className="panel" data-testid="search-loading" aria-busy="true">
      <p className="muted" role="status">
        Searching…
      </p>
      <div className="skeleton" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} />
        ))}
      </div>
    </section>
  );
}

function asked(q: SearchQuery): string {
  return [q.title && `“${q.title}”`, q.city, q.state].filter(Boolean).join(", ");
}

async function Results({ q }: { q: SearchQuery }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("search_people", {
    p_title: q.title || null,
    p_city: q.city || null,
    p_state: q.state || null,
    p_page: q.page,
  });

  if (error) {
    const tooLong = error.code === "22023";
    return (
      <Notice tone="error" title={tooLong ? "Check your search" : "Search did not run"} role="alert" data-testid="search-error">
        <p>{tooLong ? error.message : "The search service did not answer. Your search is kept above; press Search to try again."}</p>
      </Notice>
    );
  }

  const rows = (data ?? []) as Person[];
  if (rows.length === 0) {
    return (
      <Panel data-testid="search-empty">
        <EmptyState icon={SearchX} title={`No people match ${asked(q)}`}>
          Check the spelling, try the full or short job title, or leave the city empty to search the whole state.
        </EmptyState>
      </Panel>
    );
  }

  const { total_count: total, page, page_size: size } = rows[0];
  const pages = Math.max(1, Math.ceil(total / size));
  const from = (page - 1) * size + 1;
  const to = from + rows.length - 1;

  return (
    <Panel
      data-testid="search-results"
      title={
        <>
          <span className="mono">{total.toLocaleString("en-US")}</span> {total === 1 ? "person" : "people"}
        </>
      }
      aside={
        <span className="muted small mono" data-testid="search-range">
          {from}–{to} of {total.toLocaleString("en-US")}
        </span>
      }
    >
      {page !== q.page && (
        <p className="muted small" data-testid="page-adjusted">
          {q.page > page ? `There is no page ${q.page}. Showing the last page.` : "Showing the first page."}
        </p>
      )}
      <div className="table-wrap">
        <table className="table results-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Title</th>
              <th scope="col">Company</th>
              <th scope="col">Location</th>
              <th scope="col">
                <span className="sr-only">Status</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} data-testid="person">
                <td className="name">
                  {p.first_name} {p.last_name}
                </td>
                <td data-label="Title">{p.title}</td>
                <td data-label="Company">{p.company_name}</td>
                <td data-label="Location">{[p.city, p.state].filter(Boolean).join(", ")}</td>
                <td className="status-cell">
                  {p.on_dnc && (
                    <Badge tone="danger" icon={Ban}>
                      Do not contact
                    </Badge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager q={q} page={page} pages={pages} />
    </Panel>
  );
}

function Pager({ q, page, pages }: { q: SearchQuery; page: number; pages: number }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Result pages">
      {page > 1 ? (
        <Link className="button secondary small" href={pageHref(q, page - 1)} rel="prev">
          <ChevronLeft aria-hidden size={16} />
          Previous
        </Link>
      ) : (
        <span className="button secondary small" aria-disabled="true">
          <ChevronLeft aria-hidden size={16} />
          Previous
        </span>
      )}
      <span className="mono small" data-testid="page-of">
        Page {page} of {pages}
      </span>
      {page < pages ? (
        <Link className="button secondary small" href={pageHref(q, page + 1)} rel="next">
          Next
          <ChevronRight aria-hidden size={16} />
        </Link>
      ) : (
        <span className="button secondary small" aria-disabled="true">
          Next
          <ChevronRight aria-hidden size={16} />
        </span>
      )}
    </nav>
  );
}

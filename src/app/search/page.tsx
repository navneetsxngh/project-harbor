import { Building2, ChevronLeft, ChevronRight, SearchX, Send, UserSearch } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { AppShell, NotAllowed } from "@/components/AppShell";
import { PersonRow } from "@/components/PersonRow";
import { SearchForm } from "@/components/SearchForm";
import { EmptyState, Notice, PageHead, Panel } from "@/components/ui";
import type { Access } from "@/lib/auth/access";
import { requireSignedIn } from "@/lib/auth/session";
import { type CityOption, pageHref, readCustomer, readSearch, type SearchQuery } from "@/lib/search";
import { createClient } from "@/lib/supabase/server";

// People search (F3). Everything runs as the signed-in user: the database
// function public.search_people checks the role again, applies row-level
// security, and returns only safe columns. Search never shows an email or a
// phone number; "Show contact" opens one person through public.open_contact.
//
// Staff have no company of their own, so they pick the customer they work
// for. Until they do, there is no "Show contact" button, and the database
// refuses a staff open without a customer anyway.

type Customer = { id: string; name: string; plan_status: string };

/** Who the opens are for: the member's own company, or the customer staff picked. */
type OpenFor = { companyId: string; name: string } | null;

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

  const params = await searchParams;
  const q = readSearch(params);
  const supabase = await createClient();
  // The form's lists, from the database with the same role check as search.
  // A list that fails to load only turns its field back into a text box.
  const [states, cities, titles] = await Promise.all([
    supabase.rpc("search_states"),
    supabase.rpc("search_cities"),
    supabase.rpc("search_titles"),
  ]);
  const stateList = (states.data as string[] | null) ?? [];
  const cityList = cities.error ? null : ((cities.data as CityOption[] | null) ?? []);
  const titleList = titles.error ? null : ((titles.data as string[] | null) ?? []);

  // Staff: the customer list (staff can read every company) and the one picked.
  let customers: Customer[] = [];
  let openFor: OpenFor = null;
  const customer = access.kind === "staff" ? readCustomer(params) : "";
  if (access.kind === "staff") {
    const { data } = await supabase.from("companies").select("id, name, plan_status").order("name");
    customers = (data as Customer[] | null) ?? [];
    const picked = customers.find((c) => c.id === customer);
    if (picked) openFor = { companyId: picked.id, name: picked.name };
  } else if (access.kind === "member") {
    openFor = { companyId: access.companyId, name: access.companyName };
  }
  const key = `${q.title}|${q.city}|${q.state}|${q.page}|${openFor?.companyId ?? ""}`;

  return (
    <AppShell access={access} current="/search">
      <PageHead
        eyebrow={access.kind === "member" ? `${access.companyName} · People search` : "Harbor staff · People search"}
        title="Find people"
        lead="Search by job title, city and state. Email and direct number stay hidden until you press Show contact, which uses one record. Opening someone your company already opened is free."
      />

      {access.kind === "staff" && <CustomerPicker customers={customers} picked={openFor} q={q} />}

      <Panel className="search-panel">
        <SearchForm key={key} initial={q} states={stateList} cities={cityList} titles={titleList} customer={access.kind === "staff" ? openFor?.companyId ?? "" : ""} />
        {states.error && (
          <p className="hint hint-error" role="alert">
            The state list could not be loaded. You can still search by job title and city.
          </p>
        )}
      </Panel>

      {q.asked ? (
        <Suspense key={key} fallback={<ResultsLoading />}>
          <Results q={q} access={access} openFor={openFor} />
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

function CustomerPicker({ customers, picked, q }: { customers: Customer[]; picked: OpenFor; q: SearchQuery }) {
  return (
    <Panel className="customer-picker" data-testid="customer-picker">
      <form action="/search" method="get" className="inline-form">
        {q.title && <input type="hidden" name="title" value={q.title} />}
        {q.city && <input type="hidden" name="city" value={q.city} />}
        {q.state && <input type="hidden" name="state" value={q.state} />}
        <label htmlFor="customer" className="customer-label">
          <Building2 aria-hidden size={16} />
          Working for customer
        </label>
        <select id="customer" name="customer" defaultValue={picked?.companyId ?? ""}>
          <option value="">No customer picked</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
              {c.plan_status === "active" ? "" : " (no active plan)"}
            </option>
          ))}
        </select>
        <button type="submit" className="button secondary small">
          Use this customer
        </button>
      </form>
      {picked ? (
        <p className="muted small" data-testid="working-for">
          Contacts you open use <strong>{picked.name}</strong>&rsquo;s records and plan, and the log shows it was Harbor staff.
        </p>
      ) : (
        <p className="muted small" data-testid="pick-customer">
          Pick a customer to open contacts for them. Records are charged to that customer. Staff have no records of their own.
        </p>
      )}
    </Panel>
  );
}

async function Results({ q, access, openFor }: { q: SearchQuery; access: Exclude<Access, { kind: "signed_out" }>; openFor: OpenFor }) {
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

  // Which people on this page the company already opened, so the page can say
  // "Opened" and "View, free". Row-level security limits members to their own
  // company; staff read the customer they picked.
  const opened = new Set<string>();
  if (openFor) {
    const { data: opens } = await supabase
      .from("contact_opens")
      .select("person_id")
      .eq("company_id", openFor.companyId)
      .in(
        "person_id",
        rows.map((r) => r.id),
      );
    for (const o of (opens ?? []) as { person_id: string }[]) opened.add(o.person_id);
  }
  const customer = access.kind === "staff" ? openFor?.companyId ?? null : null;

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
              <th scope="col">
                <span className="sr-only">Contact</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <PersonRow
                key={p.id}
                person={p}
                opened={opened.has(p.id)}
                canOpen={openFor !== null}
                customerId={customer}
                pickForm={openFor ? "campaign-pick" : undefined}
              />
            ))}
          </tbody>
        </table>
      </div>
      {openFor && (
        <form id="campaign-pick" action="/campaigns/add" method="get" className="pick-bar" data-testid="campaign-pick">
          {customer && <input type="hidden" name="customer" value={customer} />}
          <p className="muted small">Tick people on this page, then add them to a campaign. You see how many records it uses before anything happens.</p>
          <button type="submit" className="button secondary">
            <Send aria-hidden size={16} />
            Add selected to a campaign
          </button>
        </form>
      )}
      <Pager q={q} page={page} pages={pages} customer={customer ?? ""} />
    </Panel>
  );
}

function Pager({ q, page, pages, customer }: { q: SearchQuery; page: number; pages: number; customer: string }) {
  if (pages <= 1) return null;
  return (
    <nav className="pager" aria-label="Result pages">
      {page > 1 ? (
        <Link className="button secondary small" href={pageHref(q, page - 1, customer)} rel="prev">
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
        <Link className="button secondary small" href={pageHref(q, page + 1, customer)} rel="next">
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

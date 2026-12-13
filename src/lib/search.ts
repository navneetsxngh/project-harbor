// Reading the search form and page from the URL. The database applies the
// same rules again (public.search_people); this only keeps the page tidy.
// Symbols such as % and _ are passed through as typed: the database treats
// every character literally.

export type SearchInput = { title: string; city: string; state: string };
export type SearchQuery = SearchInput & { page: number; asked: boolean };
type Param = string | string[] | undefined;

const MAX_LENGTH = 100;
const MAX_PAGE = 1_000_000;

function first(v: Param): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function field(v: Param): string {
  return first(v).trim().slice(0, MAX_LENGTH);
}

/** Zero, negative, text, decimals or missing mean page 1. Huge numbers are capped. */
export function parsePage(v: Param): number {
  const raw = first(v).trim();
  if (!/^\d+$/.test(raw)) return 1;
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) return MAX_PAGE;
  return Math.min(Math.max(n, 1), MAX_PAGE);
}

export function readSearch(params: Record<string, Param>): SearchQuery {
  const title = field(params.title);
  const city = field(params.city);
  const state = field(params.state);
  return { title, city, state, page: parsePage(params.page), asked: Boolean(title || city || state) };
}

/**
 * The customer a staff member works for, from the URL. Only an id is kept;
 * the database checks that the customer exists and that the caller is staff.
 */
export function readCustomer(params: Record<string, Param>): string {
  const v = first(params.customer).trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : "";
}

export function pageHref(q: SearchInput, page: number, customer = ""): string {
  const params = new URLSearchParams();
  if (q.title) params.set("title", q.title);
  if (q.city) params.set("city", q.city);
  if (q.state) params.set("state", q.state);
  if (customer) params.set("customer", customer);
  params.set("page", String(page));
  return `/search?${params.toString()}`;
}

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

// ---------------------------------------------------------------------------
// Search form lists (DECISIONS.md, "Search form lists"). The lists come from
// the database (public.search_cities, public.search_titles); these only
// choose what to show. Search itself still matches exactly what is sent.
// ---------------------------------------------------------------------------

export type CityOption = { state: string | null; city: string };
export type Choice = { value: string; label: string };

function norm(v: string): string {
  return v.trim().replace(/\s+/g, " ").toLowerCase();
}

function byName(a: string, b: string): number {
  return a.localeCompare(b, "en-US", { sensitivity: "base" });
}

/** The city dropdown: the picked state's cities, or every city with its state. */
export function cityChoices(cities: CityOption[], state: string): Choice[] {
  if (state) {
    return cities
      .filter((c) => c.state === state)
      .map((c) => c.city)
      .sort(byName)
      .map((city) => ({ value: city, label: city }));
  }
  const states = new Map<string, { city: string; states: Set<string> }>();
  for (const c of cities) {
    const key = norm(c.city);
    const entry = states.get(key) ?? { city: c.city, states: new Set<string>() };
    if (c.state) entry.states.add(c.state);
    states.set(key, entry);
  }
  return [...states.values()]
    .sort((a, b) => byName(a.city, b.city))
    .map(({ city, states: s }) => {
      const list = [...s].sort();
      const where = list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list.at(-1)}`;
      return { value: city, label: where ? `${city}, ${where}` : city };
    });
}

/**
 * The city shown for a search: the list's spelling when it is in the list
 * (ignoring case and spaces), otherwise as typed, so an old link still shows
 * what was searched.
 */
export function canonicalCity(cities: CityOption[], state: string, city: string): string {
  if (!norm(city)) return "";
  return cityChoices(cities, state).find((c) => norm(c.value) === norm(city))?.value ?? city;
}

/** After the state changes: keep the city only if the new state has it. */
export function cityAfterStateChange(cities: CityOption[], state: string, city: string): string {
  if (!state) return city;
  return cityChoices(cities, state).find((c) => norm(c.value) === norm(city))?.value ?? "";
}

/** Titles to suggest: all of them for an empty box, otherwise those containing the text. */
export function matchTitles(titles: string[], typed: string): string[] {
  const t = norm(typed);
  if (!t) return titles;
  return titles.filter((title) => norm(title).includes(t));
}

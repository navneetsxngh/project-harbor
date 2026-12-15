"use client";
// The people search form. It is a plain GET form, so it works without
// JavaScript and every search has its own URL. With JavaScript it navigates
// in a transition, so the button reads "Searching…" until results arrive.
// Every rule is checked again in the database (public.search_people).
//
// The city dropdown and the job title suggestions come from the database
// (public.search_cities, public.search_titles). They only help people pick:
// what is sent is matched exactly as before. If a list did not load, the
// field falls back to a plain text box, so typed searches still work.

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { type CityOption, canonicalCity, cityAfterStateChange, cityChoices, pageHref, type SearchInput } from "@/lib/search";
import { TitleCombobox } from "./TitleCombobox";
import { Field } from "./ui";

export function SearchForm({
  initial,
  states,
  cities,
  titles,
  customer = "",
}: {
  initial: SearchInput;
  states: string[];
  /** null when the list did not load: the city is then typed. */
  cities: CityOption[] | null;
  /** null when the list did not load: no suggestions, the title is typed. */
  titles: string[] | null;
  customer?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState(initial.title);
  const [city, setCity] = useState(cities ? canonicalCity(cities, initial.state, initial.city) : initial.city);
  const [state, setState] = useState(initial.state);
  const [error, setError] = useState<string | null>(null);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = { title: title.trim(), city: city.trim(), state };
    if (!q.title && !q.city && !q.state) {
      setError("Enter a job title, city or state.");
      return;
    }
    setError(null);
    startTransition(() => router.push(pageHref(q, 1, customer)));
  }

  function onState(next: string) {
    setState(next);
    if (cities) setCity(cityAfterStateChange(cities, next, city));
  }

  // A state or city in the URL that is not in the list still shows, so the
  // form matches what was searched (old links, typos).
  const stateOptions = state && !states.includes(state) ? [...states, state] : states;
  const cityOptions = cities ? cityChoices(cities, state) : [];
  if (cities && city && !cityOptions.some((c) => c.value === city)) cityOptions.push({ value: city, label: city });

  const titleHint = titles ? "For example CFO or Chief Financial Officer" : "Suggestions did not load. Type the title, for example CFO";

  return (
    <form action="/search" method="get" className="search-form" onSubmit={onSubmit} role="search" aria-label="People">
      {customer && <input type="hidden" name="customer" value={customer} />}
      <Field id="search-title" label="Job title" hint={error ? undefined : titleHint} error={error}>
        {titles ? (
          <TitleCombobox
            id="search-title"
            name="title"
            value={title}
            titles={titles}
            onChange={setTitle}
            describedBy={error ? "search-title-error" : undefined}
          />
        ) : (
          <input
            id="search-title"
            name="title"
            type="search"
            value={title}
            maxLength={100}
            autoComplete="off"
            placeholder="Any job title"
            aria-describedby={error ? "search-title-error" : undefined}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <Field id="search-city" label="City" hint={cities ? undefined : "The city list did not load. Type the city."}>
        {cities ? (
          <select id="search-city" name="city" value={city} onChange={(e) => setCity(e.target.value)}>
            <option value="">Any city</option>
            {cityOptions.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="search-city"
            name="city"
            type="search"
            value={city}
            maxLength={100}
            autoComplete="off"
            placeholder="Any city"
            onChange={(e) => setCity(e.target.value)}
          />
        )}
      </Field>
      <Field id="search-state" label="State">
        <select id="search-state" name="state" value={state} onChange={(e) => onState(e.target.value)}>
          <option value="">Any state</option>
          {stateOptions.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </Field>
      <div className="search-submit">
        <button type="submit" className="button" disabled={pending}>
          <Search aria-hidden size={16} />
          {pending ? "Searching…" : "Search"}
        </button>
      </div>
    </form>
  );
}

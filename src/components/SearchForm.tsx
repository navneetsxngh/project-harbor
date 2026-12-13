"use client";
// The people search form. It is a plain GET form, so it works without
// JavaScript and every search has its own URL. With JavaScript it navigates
// in a transition, so the button reads "Searching…" until results arrive.
// Every rule is checked again in the database (public.search_people).

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";
import { pageHref, type SearchInput } from "@/lib/search";
import { Field } from "./ui";

export function SearchForm({ initial, states, customer = "" }: { initial: SearchInput; states: string[]; customer?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState(initial.title);
  const [city, setCity] = useState(initial.city);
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

  // A state in the URL that is not in the list still shows, so the form
  // matches what was searched.
  const stateOptions = state && !states.includes(state) ? [...states, state] : states;

  return (
    <form action="/search" method="get" className="search-form" onSubmit={onSubmit} role="search" aria-label="People">
      {customer && <input type="hidden" name="customer" value={customer} />}
      <Field id="search-title" label="Job title" hint={error ? undefined : "For example CFO or Chief Financial Officer"} error={error}>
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
      </Field>
      <Field id="search-city" label="City">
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
      </Field>
      <Field id="search-state" label="State">
        <select id="search-state" name="state" value={state} onChange={(e) => setState(e.target.value)}>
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

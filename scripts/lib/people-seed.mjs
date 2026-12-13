// Turns seed_people.csv into people, then loads them (DECISIONS.md: "Seed
// data", "Phone numbers", "Seed loader and search").
//
// - Same person: first name, last name and company domain, ignoring case and spaces.
// - Winner: latest updated_at; on a tie, the vendor_a copy.
// - Do-not-contact if any copy is.
// - Email in lowercase, from the winner, or the other copy if the winner has none.
// - Direct number from the winner only if it is marked direct and that number
//   is never mobile, blank or any other type anywhere in the file (rule 6.5).
//
// Loading connects with the local DATABASE_URL (never service_role), runs in
// one transaction, and only writes rows whose data really changed, so a second
// run changes nothing.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SEED_FILE = path.join(root, "Project_Harbor_Build_Test", "seed_people.csv");

/** RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF. First row is the header. */
export function parseCsv(text) {
  const records = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    records.push(row);
  }
  const nonEmpty = records.filter((r) => !(r.length === 1 && r[0] === ""));
  const [header, ...rows] = nonEmpty;
  if (!header) return [];
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ""])));
}

const squash = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, "");
const clean = (s) => {
  const v = String(s ?? "").trim().replace(/\s+/g, " ");
  return v === "" ? null : v;
};
const digits = (s) => String(s ?? "").replace(/\D/g, "");

/** Stable key for a person: name and company domain, ignoring case and spaces. */
export function personKey(firstName, lastName, domain) {
  return `${squash(firstName)}|${squash(lastName)}|${squash(domain)}`;
}

function newer(a, b) {
  // true when copy a should win over copy b
  const da = String(a.updated_at ?? "").trim();
  const db = String(b.updated_at ?? "").trim();
  if (da !== db) return da > db;
  const aIsA = String(a.source ?? "").trim() === "vendor_a";
  const bIsA = String(b.source ?? "").trim() === "vendor_a";
  return aIsA && !bIsA;
}

/** Rows from parseCsv to one record per person, plus counts. */
export function buildPeople(rows) {
  // Numbers that are mobile, untyped or anything but direct anywhere in the file.
  const hidden = new Set();
  for (const r of rows) {
    const n = digits(r.phone);
    if (n && String(r.phone_type ?? "").trim().toLowerCase() !== "direct") hidden.add(n);
  }

  const groups = new Map();
  for (const r of rows) {
    const key = personKey(r.first_name, r.last_name, r.company_domain);
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }

  const people = [];
  for (const [key, copies] of groups) {
    let winner = copies[0];
    for (const c of copies.slice(1)) if (newer(c, winner)) winner = c;

    const emailCopy = clean(winner.email) ? winner : copies.find((c) => clean(c.email));
    const email = emailCopy ? clean(emailCopy.email).toLowerCase() : null;
    const phone = digits(winner.phone);
    const isDirect = String(winner.phone_type ?? "").trim().toLowerCase() === "direct";

    people.push({
      person_key: key,
      first_name: clean(winner.first_name) ?? "",
      last_name: clean(winner.last_name) ?? "",
      title: clean(winner.title),
      company_name: clean(winner.company),
      company_domain: clean(winner.company_domain)?.toLowerCase() ?? null,
      city: clean(winner.city),
      state: clean(winner.state)?.toUpperCase() ?? null,
      on_dnc: copies.some((c) => String(c.on_dnc ?? "").trim().toLowerCase() === "true"),
      has_email: email !== null,
      source_updated_at: clean(winner.updated_at),
      email,
      direct_phone: phone && isDirect && !hidden.has(phone) ? phone : null,
    });
  }

  return { people, stats: { rows: rows.length, people: people.length, duplicates: rows.length - people.length } };
}

const COLUMNS = [
  "person_key",
  "first_name",
  "last_name",
  "title",
  "company_name",
  "company_domain",
  "city",
  "state",
  "on_dnc",
  "has_email",
  "source_updated_at",
  "email",
  "direct_phone",
];

/**
 * Loads people into public.people and private.contacts in one transaction.
 * Inserts new people, updates only rows whose data changed, never deletes.
 * Writes one staff-only log entry when something changed.
 */
export async function loadPeople(sql, people) {
  return sql.begin(async (tx) => {
    await tx`
      create temp table seed_people_stage (
        person_key text primary key,
        first_name text not null,
        last_name text not null,
        title text,
        company_name text,
        company_domain text,
        city text,
        state text,
        on_dnc boolean not null,
        has_email boolean not null,
        source_updated_at timestamptz,
        email text,
        direct_phone text
      ) on commit drop`;

    for (let i = 0; i < people.length; i += 1000) {
      await tx`insert into seed_people_stage ${tx(people.slice(i, i + 1000), ...COLUMNS)}`;
    }

    const peopleRows = await tx`
      insert into public.people as p
        (person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email, source_updated_at)
      select person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email, source_updated_at
      from seed_people_stage
      on conflict (person_key) do update set
        first_name = excluded.first_name,
        last_name = excluded.last_name,
        title = excluded.title,
        company_name = excluded.company_name,
        company_domain = excluded.company_domain,
        city = excluded.city,
        state = excluded.state,
        on_dnc = excluded.on_dnc,
        has_email = excluded.has_email,
        source_updated_at = excluded.source_updated_at
      where (p.first_name, p.last_name, p.title, p.company_name, p.company_domain, p.city, p.state,
             p.on_dnc, p.has_email, p.source_updated_at)
            is distinct from
            (excluded.first_name, excluded.last_name, excluded.title, excluded.company_name, excluded.company_domain,
             excluded.city, excluded.state, excluded.on_dnc, excluded.has_email, excluded.source_updated_at)
      returning (xmax = 0) as inserted`;

    const contactRows = await tx`
      insert into private.contacts as c (person_id, email, direct_phone)
      select p.id, s.email, s.direct_phone
      from seed_people_stage s
      join public.people p on p.person_key = s.person_key
      on conflict (person_id) do update set
        email = excluded.email,
        direct_phone = excluded.direct_phone,
        updated_at = now()
      where (c.email, c.direct_phone) is distinct from (excluded.email, excluded.direct_phone)
      returning (xmax = 0) as inserted`;

    const changes = {
      peopleInserted: peopleRows.filter((r) => r.inserted).length,
      peopleUpdated: peopleRows.filter((r) => !r.inserted).length,
      contactsInserted: contactRows.filter((r) => r.inserted).length,
      contactsUpdated: contactRows.filter((r) => !r.inserted).length,
    };

    if (Object.values(changes).some((n) => n > 0)) {
      await tx`select private.write_activity_log(null, 'people seed loaded', ${tx.json(changes)}, false)`;
    }
    return changes;
  });
}

/** Reads the seed file, builds people and loads them. */
export async function seedPeopleFromFile(sql, file = SEED_FILE) {
  const { people, stats } = buildPeople(parseCsv(readFileSync(file, "utf8")));
  const changes = await loadPeople(sql, people);
  return { stats, changes };
}

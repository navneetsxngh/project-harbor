// Rules for turning seed_people.csv into people (DECISIONS.md, "Seed data",
// "Phone numbers", "Seed loader and search"). Pure functions, no database.
import { describe, expect, it } from "vitest";
import { buildPeople, parseCsv, personKey } from "../../scripts/lib/people-seed.mjs";

const HEADER =
  "source,source_record_id,first_name,last_name,title,company,company_domain,email,phone,phone_type,city,state,industry,on_dnc,updated_at";

type Row = Partial<Record<string, string>>;

function csv(...rows: Row[]): string {
  const cols = HEADER.split(",");
  const base: Row = {
    source: "vendor_a",
    source_record_id: "A1",
    first_name: "Pat",
    last_name: "Lee",
    title: "CFO",
    company: "Acme Example",
    company_domain: "acme.example",
    email: "pat.lee@acme.example",
    phone: "2145550001",
    phone_type: "direct",
    city: "Dallas",
    state: "TX",
    industry: "Foods",
    on_dnc: "false",
    updated_at: "2026-01-01",
  };
  return [HEADER, ...rows.map((r) => cols.map((c) => ({ ...base, ...r })[c] ?? "").join(","))].join("\n");
}

function only(text: string) {
  const { people } = buildPeople(parseCsv(text));
  expect(people).toHaveLength(1);
  return people[0];
}

describe("parseCsv", () => {
  it("reads the header and rows, with Windows line endings and a trailing newline", () => {
    const rows = parseCsv("a,b,c\r\n1,,3\r\n4,5,6\r\n");
    expect(rows).toEqual([
      { a: "1", b: "", c: "3" },
      { a: "4", b: "5", c: "6" },
    ]);
  });

  it("handles quoted fields with commas and doubled quotes", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([{ a: "x, y", b: 'say "hi"' }]);
  });
});

describe("personKey", () => {
  it("ignores case and spaces in first name, last name and domain", () => {
    expect(personKey(" Pat ", "Mc Lee", "ACME.example")).toBe(personKey("pat", "mclee", "acme.example "));
  });

  it("differs when the company domain differs (same name at two companies = two people)", () => {
    expect(personKey("Pat", "Lee", "acme.example")).not.toBe(personKey("Pat", "Lee", "other.example"));
  });
});

describe("buildPeople: duplicates", () => {
  it("merges copies with the same name and domain into one person", () => {
    const { people, stats } = buildPeople(
      parseCsv(csv({ source: "vendor_a" }, { source: "vendor_b", first_name: "PAT", last_name: " lee", company_domain: "ACME.example" })),
    );
    expect(people).toHaveLength(1);
    expect(stats).toMatchObject({ rows: 2, people: 1, duplicates: 1 });
  });

  it("keeps the copy with the latest updated_at", () => {
    const p = only(csv({ source: "vendor_a", title: "Old title", updated_at: "2026-01-01" }, { source: "vendor_b", title: "New title", updated_at: "2026-03-01" }));
    expect(p.title).toBe("New title");
    expect(p.source_updated_at).toBe("2026-03-01");
  });

  it("keeps the vendor_a copy when both copies have the same date, whatever the order", () => {
    const p1 = only(csv({ source: "vendor_b", title: "From B" }, { source: "vendor_a", title: "From A" }));
    const p2 = only(csv({ source: "vendor_a", title: "From A" }, { source: "vendor_b", title: "From B" }));
    expect(p1.title).toBe("From A");
    expect(p2.title).toBe("From A");
  });

  it("is do-not-contact if any copy is", () => {
    expect(only(csv({ on_dnc: "false", updated_at: "2026-05-01" }, { source: "vendor_b", on_dnc: "true" })).on_dnc).toBe(true);
    expect(only(csv({ on_dnc: "TRUE" })).on_dnc).toBe(true);
    expect(only(csv({ on_dnc: "false" })).on_dnc).toBe(false);
  });
});

describe("buildPeople: email", () => {
  it("stores email in lowercase", () => {
    expect(only(csv({ email: "Pat.Lee@ACME.example" })).email).toBe("pat.lee@acme.example");
  });

  it("marks a person with no email on any copy as not searchable", () => {
    const p = only(csv({ email: "" }, { source: "vendor_b", email: "" }));
    expect(p.email).toBeNull();
    expect(p.has_email).toBe(false);
  });

  it("uses the other copy's email when the winning copy has none", () => {
    const p = only(csv({ email: "", updated_at: "2026-05-01" }, { source: "vendor_b", email: "PAT.LEE@acme.example", updated_at: "2026-01-01" }));
    expect(p.email).toBe("pat.lee@acme.example");
    expect(p.has_email).toBe(true);
  });
});

describe("buildPeople: phone numbers (rule 6.5)", () => {
  it("keeps a direct number that is direct everywhere in the file", () => {
    expect(only(csv({ phone: "214-555-0001", phone_type: "direct" })).direct_phone).toBe("2145550001");
  });

  it("never keeps a mobile number", () => {
    expect(only(csv({ phone_type: "mobile" })).direct_phone).toBeNull();
  });

  it("never keeps a number with no type", () => {
    expect(only(csv({ phone_type: "" })).direct_phone).toBeNull();
  });

  it("never keeps a number with an unknown type", () => {
    expect(only(csv({ phone_type: "fax" })).direct_phone).toBeNull();
  });

  it("hides a direct number that is mobile for someone else in the file", () => {
    const { people } = buildPeople(
      parseCsv(
        csv(
          { first_name: "Pat", phone: "2145550001", phone_type: "direct" },
          { first_name: "Sam", source_record_id: "A2", phone: "(214) 555-0001", phone_type: "mobile" },
        ),
      ),
    );
    expect(people.map((p) => p.direct_phone)).toEqual([null, null]);
  });

  it("hides a direct number that has no type for someone else in the file", () => {
    const { people } = buildPeople(
      parseCsv(
        csv(
          { first_name: "Pat", phone: "2145550001", phone_type: "direct" },
          { first_name: "Sam", source_record_id: "A2", phone: "2145550001", phone_type: "" },
        ),
      ),
    );
    expect(people.every((p) => p.direct_phone === null)).toBe(true);
  });

  it("does not take a direct number from the losing copy", () => {
    const p = only(csv({ phone_type: "mobile", updated_at: "2026-05-01" }, { source: "vendor_b", phone: "2145550002", phone_type: "direct" }));
    expect(p.direct_phone).toBeNull();
  });
});

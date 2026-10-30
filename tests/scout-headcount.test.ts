import { describe, expect, it } from "vitest";
import { headcountWithin, parseHeadcount, supportsHeadcountEvidence } from "../src/lib/agents/scout/headcount";
import { headcountSchema } from "../src/lib/agents/scout/schemas";

describe("published company headcount", () => {
  it.each(["Employees 10 - 49", "Employees10-49", "Employees: 10–49", "Staff: 10-49"])("reads a published directory label: %s", (quote) => {
    expect(supportsHeadcountEvidence(quote, "10-49")).toBe(true);
  });
  it.each(["View all employees 20", "Employees 20 on LinkedIn", "Engineering team employees: 20", "Employees: 20,000", "Employees: 20.5"])("rejects misleading employee labels: %s", (quote) => {
    expect(supportsHeadcountEvidence(quote, "20")).toBe(false);
  });
  it.each(["10", "20", "12-18", "10-20"])("accepts %s wholly inside an inclusive 10–20 request", (actual) => {
    expect(headcountWithin(actual, "10-20")).toBe(true);
  });
  it.each([null, "9", "21", "1-10", "11-50", "20+", "20-10", "0", "9999999", "10; DROP TABLE users"])("does not prove 10–20 from %s", (actual) => {
    expect(headcountWithin(actual, "10-20")).toBe(false);
  });
  it("handles unbounded ranges without treating an overlap as containment", () => {
    expect(headcountWithin("250+", "200+")).toBe(true);
    expect(headcountWithin("200-250", "200+")).toBe(true);
    expect(headcountWithin("190-210", "200+")).toBe(false);
    expect(headcountWithin("200+", "200-500")).toBe(false);
  });
  it("accepts exact counts in the contract and rejects reversed ranges", () => {
    expect(headcountSchema.safeParse("20").success).toBe(true);
    expect(headcountSchema.safeParse("20-10").success).toBe(false);
    expect(parseHeadcount("20")).toEqual({ min: 20, max: 20 });
  });
  it.each(["Acme headcount:20,100 employees", "Acme headcount:20 100 employees"])("does not reuse a trailing numeric fragment: %s", (quote) => {
    expect(supportsHeadcountEvidence(quote, "100")).toBe(false);
  });
  it.each(["Acme has 20 employees.", "Acme\nTeam Size:20", "Acme Founded:2020 Batch:Summer 2021 Team Size:20", "Acme company headcount: 20", "Acme has 12–18 employees."])("requires literal headcount context: %s", (quote) => {
    expect(supportsHeadcountEvidence(quote, quote.includes("12–18") ? "12-18" : "20")).toBe(true);
  });
  it.each(["Acme was founded in 2020.", "Acme has 20 customers.", "Acme hires developers with 10-20 years of experience.", "Acme engineering department: 20 employees.", "Acme engineering Team Size:20", "View all 20 employees", "Acme has 20 employees on LinkedIn.", "Acme Headcount: 20,000", "Acme Headcount: 20.5", "Acme has 20 employees in its engineering department.", "View all\n20 employees", "Acme has 20 employees on\nLinkedIn.", "Acme has 20+ employees.", "Acme has over 20 employees.", "Acme has about 20 employees."])("rejects unrelated, departmental or non-exact wording: %s", (quote) => {
    expect(supportsHeadcountEvidence(quote, "20")).toBe(false);
  });
});

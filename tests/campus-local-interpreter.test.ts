import { describe, expect, it } from "vitest";
import { interpretCampusLocally } from "../src/lib/campus/local-interpreter";
import type { CampusCandidates } from "../src/lib/campus/proposals";

const candidates: CampusCandidates = {
  companies: [{ id: "22000000-0000-4000-8000-000000000001", name: "Acme" }],
  drives: [{ id: "42000000-0000-4000-8000-000000000001", title: "Graduate Engineer", companyName: "Acme", status: "open" }],
  outreach: [{ id: "32000000-0000-4000-8000-000000000001", companyName: "Acme", collegeName: "Assigned College", stage: "lead_discovered_in_datalake" }], contacts: [],
};
describe("local campus command interpretation", () => {
  it("extracts a relationship stage and an exact user-provided note without a provider", () => {
    expect(interpretCampusLocally("Mark Acme relationship contacted; note: We spoke to the recruiter yesterday.", "tpo", candidates)).toMatchObject({ action: "update_outreach", targetId: candidates.outreach[0].id, changes: expect.arrayContaining([{ field: "stage", value: "contacted" }, { field: "appendNote", value: "We spoke to the recruiter yesterday." }]) });
  });
  it("identifies a named drive and requested status", () => {
    expect(interpretCampusLocally("Close the Graduate Engineer drive for Acme", "tpo", candidates)).toEqual({ action: "update_drive", targetId: candidates.drives[0].id, changes: [{ field: "status", value: "closed" }] });
  });
  it("never guesses between relationships, and does not interpret negated milestones as completed", () => {
    const ambiguous = { ...candidates, outreach: [...candidates.outreach, { ...candidates.outreach[0], id: "32000000-0000-4000-8000-000000000002", collegeName: "Other College" }] };
    expect(() => interpretCampusLocally("Mark Acme relationship contacted; note: We spoke yesterday.", "company", ambiguous)).toThrow();
    expect(() => interpretCampusLocally("Do not mark Acme contacted.", "tpo", candidates)).toThrow();
    expect(() => interpretCampusLocally("Mark Acme relationship not contacted; note: We have not spoken to them yet.", "tpo", candidates)).toThrow();
    expect(() => interpretCampusLocally("Mark Acme relationship not yet contacted; note: We have not spoken to them yet.", "tpo", candidates)).toThrow();
  });
  it("chooses the target from the command, not from another name mentioned in the note", () => {
    const two = { ...candidates, outreach: [...candidates.outreach, { ...candidates.outreach[0], id: "32000000-0000-4000-8000-000000000002", companyName: "LongerCorp" }] };
    expect(interpretCampusLocally("Mark Acme contacted; note: We discussed LongerCorp yesterday.", "tpo", two).targetId).toBe(candidates.outreach[0].id);
  });
  it("matches company names containing regex punctuation literally", () => {
    const punctuated = { ...candidates, outreach: [{ ...candidates.outreach[0], companyName: "C++ Labs (India)" }] };
    expect(interpretCampusLocally("Mark C++ Labs (India) contacted; note: We spoke on Monday.", "tpo", punctuated).targetId).toBe(candidates.outreach[0].id);
  });
  it("prepares a new named relationship without fabricating a note", () => {
    expect(interpretCampusLocally("Create an outreach relationship for Acme", "tpo", candidates)).toEqual({ action: "create_outreach", targetId: candidates.companies[0].id, changes: [] });
  });
  it("does not turn a word in a note or description into an unrequested stage change", () => {
    expect(interpretCampusLocally("Add a note to the Acme relationship; note: They were contacted yesterday.", "tpo", candidates)).toEqual({ action: "update_outreach", targetId: candidates.outreach[0].id, changes: [{ field: "appendNote", value: "They were contacted yesterday." }] });
    expect(interpretCampusLocally("Update the Graduate Engineer drive for Acme; description: The closed network needs repair.", "tpo", candidates).changes).toEqual([{ field: "description", value: "The closed network needs repair." }]);
    expect(interpretCampusLocally("Mark Acme contacted; note: We discussed the new campus drive yesterday.", "tpo", candidates).action).toBe("update_outreach");
  });
  it.each(["Open Source Engineer", "Closed Network Engineer", "Completed Projects Engineer"])("does not infer a status from the drive title %s", (title) => {
    const named = { ...candidates, drives: [{ ...candidates.drives[0], title, status: "closed" }] };
    expect(interpretCampusLocally(`Update the ${title} drive for Acme; deadline: 2030-10-28T12:00:00Z`, "tpo", named).changes)
      .toEqual([{ field: "applicationDeadline", value: "2030-10-28T12:00:00Z" }]);
  });
  it("keeps contact-removal instructions inside a note as note text", () => {
    const note = "We agreed to remove the contact from the old invite list.";
    expect(interpretCampusLocally(`Add a note to the Acme relationship; note: ${note}`, "tpo", candidates).changes)
      .toEqual([{ field: "appendNote", value: note }]);
    expect(interpretCampusLocally("Remove the contact from the Acme relationship", "tpo", candidates).changes)
      .toEqual([{ field: "primaryContactId", value: "" }]);
  });
  it("does not infer a milestone from the company name", () => {
    const named = { ...candidates, outreach: [{ ...candidates.outreach[0], companyName: "Contacted Partners" }] };
    expect(interpretCampusLocally("Update the Contacted Partners relationship; note: The recruiter asked for a follow-up.", "tpo", named).changes)
      .toEqual([{ field: "appendNote", value: "The recruiter asked for a follow-up." }]);
  });
});

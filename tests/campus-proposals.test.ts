import { describe, expect, it, vi } from "vitest";
import { createCampusProposalService } from "../src/lib/campus/proposals";
import { createCampusProposalHandler } from "../src/lib/campus/proposal-http";
import { createDashboardCommandHandler } from "../src/lib/dashboard/command";
import { readDashboardCommandStream } from "../src/lib/dashboard/command-stream";
import type { CampusWorkspace } from "../src/lib/campus/types";

const tpo = { userId: "12000000-0000-4000-8000-000000000001", role: "tpo" as const };
const rep = { userId: "12000000-0000-4000-8000-000000000002", role: "company" as const };
const companyId = "22000000-0000-4000-8000-000000000001";
const relationId = "32000000-0000-4000-8000-000000000001";
const driveId = "42000000-0000-4000-8000-000000000001";
const workspace: CampusWorkspace = { role: "tpo", collegeName: "Assigned College", companies: [{ id: companyId, name: "Acme", domain: "acme.com" }], contacts: [],
  outreach: [{ id: relationId, collegeName: "Assigned College", companyId, companyName: "Acme", primaryContactId: null, stage: "lead_discovered_in_datalake", notes: "Existing private note.", updatedAt: "2026-10-27T00:00:00.000Z" }],
  drives: [{ id: driveId, jobId: "52000000-0000-4000-8000-000000000001", companyId, companyName: "Acme", companyDomain: "acme.com", collegeName: "Assigned College", title: "Graduate Engineer", description: "Description supplied by the employer to the college.", location: "Mumbai", workPolicy: "hybrid", status: "open", descriptionOrigin: "provided", sourceUrl: null, sourceNote: "Provided by employer", applicationUrl: "https://careers.acme.com/apply", applicationInstructions: "", scheduledAt: null, applicationDeadline: null, timeZone: "Asia/Kolkata", minCgpa: null, graduationYears: [], eligibilityNotes: "", revision: 1, updatedAt: "2026-10-27T00:00:00.000Z", eligibility: null, application: null }],
};
const secret = "a secure test signing secret with more than thirty two bytes";
const now = new Date("2026-10-27T10:00:00.000Z");
function harness(modelOutput: unknown, time: () => Date = () => now) {
  const store = { createDrive: vi.fn(async () => ({ driveId })), updateDrive: vi.fn(async () => ({ driveId })), createOutreach: vi.fn(async () => ({ outreachId: relationId })), updateOutreach: vi.fn(async () => ({ outreachId: relationId })) };
  const interpret = vi.fn(async () => modelOutput);
  const service = createCampusProposalService({ store: () => store as never, readWorkspace: async () => workspace, interpret, secret, now: time });
  return { service, store, interpret };
}

describe("reviewed campus proposals", () => {
  it("shows a complete relationship change without writing until explicit confirmation", async () => {
    const { service, store, interpret } = harness({ action: "update_outreach", targetId: relationId, changes: [{ field: "stage", value: "contacted" }, { field: "appendNote", value: "We spoke to the recruiter yesterday." }] });
    const proposal = await service.propose(tpo, "Mark Acme contacted. We spoke to the recruiter yesterday.", { role: "tpo", collegeName: "Assigned College" });
    expect(store.updateOutreach).not.toHaveBeenCalled();
    expect(proposal.fields).toEqual(expect.arrayContaining([{ label: "Stage", before: "lead_discovered_in_datalake", after: "contacted" }, { label: "Shared notes", before: "Existing private note.", after: "Existing private note.\nWe spoke to the recruiter yesterday." }]));
    expect(JSON.stringify(interpret.mock.calls)).not.toContain("Existing private note.");
    await service.confirm(tpo, proposal.token);
    expect(store.updateOutreach).toHaveBeenCalledWith(tpo, relationId, { stage: "contacted", primaryContactId: null, notes: "Existing private note.\nWe spoke to the recruiter yesterday.", expectedUpdatedAt: "2026-10-27T00:00:00.000Z" }, { scope: { role: "tpo", collegeName: "Assigned College" } });
  });

  it("does not invent notes or select an inaccessible target", async () => {
    const invented = harness({ action: "update_outreach", targetId: relationId, changes: [{ field: "stage", value: "contacted" }, { field: "appendNote", value: "We met in person yesterday." }] });
    await expect(invented.service.propose(tpo, "Mark Acme contacted.", { role: "tpo", collegeName: "Assigned College" })).rejects.toMatchObject({ code: "CAMPUS_PROPOSAL_DETAILS" });
    const foreign = harness({ action: "update_drive", targetId: "42000000-0000-4000-8000-000000000099", changes: [{ field: "status", value: "closed" }] });
    await expect(foreign.service.propose(tpo, "Close the drive.", { role: "tpo", collegeName: "Assigned College" })).rejects.toMatchObject({ code: "CAMPUS_PROPOSAL_TARGET" });
    expect(foreign.store.updateDrive).not.toHaveBeenCalled();
  });

  it("rejects tampering, wrong user, expiry and company drive edits", async () => {
    let clock = now;
    const { service, store } = harness({ action: "update_drive", targetId: driveId, changes: [{ field: "status", value: "closed" }] }, () => clock);
    const proposal = await service.propose(tpo, "Close the Graduate Engineer drive.", { role: "tpo", collegeName: "Assigned College" });
    await expect(service.confirm(rep, proposal.token)).rejects.toMatchObject({ code: "CAMPUS_PROPOSAL_INVALID" });
    await expect(service.confirm(tpo, `${proposal.token.slice(0, -5)}XXXXX`)).rejects.toMatchObject({ code: "CAMPUS_PROPOSAL_INVALID" });
    clock = new Date(now.getTime() + 16 * 60_000);
    await expect(service.confirm(tpo, proposal.token)).rejects.toMatchObject({ code: "CAMPUS_PROPOSAL_INVALID" });
    await expect(service.propose(rep, "Close this drive.", { role: "company", companyId })).rejects.toMatchObject({ status: 403 });
    expect(store.updateDrive).not.toHaveBeenCalled();
  });

  it.each(["文", "\u0001"])("supports a long existing job description containing %s without truncating the signed review", async (character) => {
    const longWorkspace = { ...workspace, drives: [{ ...workspace.drives[0], description: character.repeat(30_000) }] };
    const updateDrive = vi.fn(async (...args: [unknown, string, { description: string }]) => { void args; return { driveId }; });
    const service = createCampusProposalService({ store: () => ({ updateDrive }) as never, readWorkspace: async () => longWorkspace,
      interpret: async () => ({ action: "update_drive", targetId: driveId, changes: [{ field: "status", value: "closed" }] }), secret, now: () => now });
    const proposal = await service.propose(tpo, "Close the Graduate Engineer drive.", { role: "tpo", collegeName: "Assigned College" });
    expect(proposal.token.length).toBeGreaterThan(100_000);
    const command = createDashboardCommandHandler({ run: async () => ({ kind: "outreach", title: "Review", message: "Review", mode: "live", items: [], proposal }) });
    const stream = await command(new Request("https://placement.com/api/dashboard/command", { method: "POST", headers: { origin: "https://placement.com", "content-type": "application/json" }, body: JSON.stringify({ role: "tpo", text: "Close drive" }) }));
    const decoded = await readDashboardCommandStream(stream);
    const confirm = createCampusProposalHandler({ requireSession: async () => tpo, confirm: service.confirm });
    const response = await confirm(new Request("https://placement.com/api/campus/proposals", { method: "POST", headers: { origin: "https://placement.com", "content-type": "application/json" }, body: JSON.stringify({ token: decoded.proposal!.token }) }));
    expect(response.status).toBe(200);
    expect(updateDrive.mock.calls[0]![2].description).toHaveLength(30_000);
  });

  it("shows the title and unique profile for contacts with the same name", async () => {
    const first = { id: "62000000-0000-4000-8000-000000000001", companyId, fullName: "Alex Lee", jobTitle: "Recruiter", email: null, linkedinUrl: "https://www.linkedin.com/in/alex-one" };
    const second = { ...first, id: "62000000-0000-4000-8000-000000000002", jobTitle: "Manager", linkedinUrl: "https://www.linkedin.com/in/alex-two" };
    const local = { ...workspace, contacts: [first, second], outreach: [{ ...workspace.outreach[0], primaryContactId: first.id }] };
    const service = createCampusProposalService({ store: () => ({}) as never, readWorkspace: async () => local,
      interpret: async () => ({ action: "update_outreach", targetId: relationId, changes: [{ field: "primaryContactId", value: second.id }] }), secret, now: () => now });
    const proposal = await service.propose(tpo, "Change Acme relationship contact to Alex Lee.", { role: "tpo", collegeName: "Assigned College" });
    expect(proposal.fields).toEqual([{ label: "Primary contact", before: "Alex Lee · Recruiter · https://www.linkedin.com/in/alex-one", after: "Alex Lee · Manager · https://www.linkedin.com/in/alex-two" }]);
  });
});

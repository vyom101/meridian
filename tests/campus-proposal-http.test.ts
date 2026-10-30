import { describe, expect, it, vi } from "vitest";
import { createCampusProposalHandler } from "../src/lib/campus/proposal-http";

const actor = { userId: "12000000-0000-4000-8000-000000000001", role: "tpo" as const };
const request = (body: unknown, origin = "https://placement.com") => new Request("https://placement.com/api/campus/proposals", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("campus proposal confirmation boundary", () => {
  it("accepts only a same-origin signed token from an authorized session", async () => {
    const confirm = vi.fn(async () => ({ outreachId: "saved" }));
    const handler = createCampusProposalHandler({ requireSession: async () => actor, confirm });
    expect((await handler(request({ token: "signed" }))).status).toBe(200);
    expect(confirm).toHaveBeenCalledWith(actor, "signed");
    expect((await handler(request({ token: "signed" }, "https://evil.com"))).status).toBe(403);
    expect((await handler(request({ token: "signed", input: {} }))).status).toBe(400);
    const student = createCampusProposalHandler({ requireSession: async () => ({ ...actor, role: "student" }), confirm });
    expect((await student(request({ token: "signed" }))).status).toBe(403);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

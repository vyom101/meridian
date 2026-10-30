import { describe, expect, it, vi } from "vitest";
import { createCompanyJobHandlers } from "../src/lib/company-jobs/http";

const rep = { userId: "11000000-0000-4000-8000-000000000001", role: "company" as const };
const body = { title: "Graduate Engineer", description: "Build TypeScript services with a small engineering team.", location: "Mumbai", workPolicy: "hybrid", applyUrl: "https://careers.acme.com/jobs/engineer", isOpen: true };
const request = (value: unknown, origin = "https://placement.com") => new Request("https://placement.com/api/company/jobs", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(value) });

describe("company posting HTTP boundary", () => {
  it("requires company access, same-origin JSON and a strict payload", async () => {
    const create = vi.fn(async () => ({ id: "saved" }));
    const handlers = createCompanyJobHandlers({ requireSession: async () => rep, store: () => ({ create }) as never });
    expect((await handlers.post(request(body))).status).toBe(200);
    expect(create).toHaveBeenCalledWith(rep, body);
    expect((await handlers.post(request(body, "https://evil.com"))).status).toBe(403);
    expect((await handlers.post(request({ ...body, companyId: "foreign" }))).status).toBe(400);
    const student = createCompanyJobHandlers({ requireSession: async () => ({ ...rep, role: "student" }), store: () => { throw Error("must not read"); } });
    expect((await student.post(request(body))).status).toBe(403);
    expect(create).toHaveBeenCalledTimes(1);
  });
});

import { describe, expect, it } from "vitest";
import { classifierExcerpt, mayBeRecruitment } from "../src/lib/agents/tracker/excerpt";
import { createTrackerService } from "../src/lib/agents/tracker/service";

describe("what the inbox classifier is sent", () => {
  it("drops quoted reply history and caps the length", () => {
    const body = "Your HackerRank assessment for Acme is ready.\n\nOn Mon, 3 Nov 2026 at 10:00, HR <hr@acme.example> wrote:\n> Thanks for applying\n> to Acme";
    expect(classifierExcerpt(body)).toBe("Your HackerRank assessment for Acme is ready.");
    expect(classifierExcerpt("x ".repeat(10_000))).toHaveLength(4_000);
    expect(classifierExcerpt("Hello\n> quoted\nWorld")).toBe("Hello\nWorld");
  });

  it("only spends an AI call on mail with a recruitment signal", () => {
    expect(mayBeRecruitment({ subject: "Your weekly grocery deals", from: "deals@shop.example", body: "50% off vegetables this weekend." })).toBe(false);
    for (const subject of ["Interview invitation", "Application received", "Unfortunately", "HackerRank test link", "Internship offer"]) expect(mayBeRecruitment({ subject, from: "x@y.example", body: "" })).toBe(true);
  });

  it("records an unrelated email as ignored without calling the model", async () => {
    let calls = 0; const events: unknown[] = [];
    const service = createTrackerService({ model: { async classify() { calls++; return null; }, async upsert() {} }, store: { async apply(value) { events.push(value); return { outcome: "ignored", applicationId: null, notification: null, duplicate: false }; } } });
    await service.processMessage("10000000-0000-4000-8000-000000000001", "40000000-0000-4000-8000-000000000001", { id: "m1", threadId: "t1", receivedAt: new Date(), subject: "Weekend sale", from: "shop@example.com", body: "Big discounts on shoes.", labels: ["INBOX"] });
    expect(calls).toBe(0);
    expect(events).toEqual([expect.objectContaining({ update: null })]);
  });
});

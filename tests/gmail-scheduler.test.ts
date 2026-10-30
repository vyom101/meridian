import { describe, expect, it, vi } from "vitest";
import { createGmailSchedulerHandler } from "../src/lib/gmail/scheduler";
describe("Gmail scheduler boundary", () => {
  it("rejects absent, short or incorrect bearer credentials before touching inboxes", async () => {
    const sync = vi.fn(async () => ({ attempted: 1, checked: 1, pending: 0, failed: 0 }));
    const secret = "a-valid-private-scheduler-secret-more-than-32-bytes";
    const run = createGmailSchedulerHandler({ secret: () => secret, sync });
    for (const authorization of [null, "Bearer wrong", `Basic ${secret}`]) {
      const headers = authorization ? { authorization } : undefined;
      expect((await run(new Request("https://app.example/api/cron/gmail", { headers }))).status).toBe(401);
    }
    expect((await createGmailSchedulerHandler({ secret: () => "short", sync })(new Request("https://app.example/api/cron/gmail"))).status).toBe(503);
    expect(sync).not.toHaveBeenCalled();
    const response = await run(new Request("https://app.example/api/cron/gmail", { headers: { authorization: `Bearer ${secret}` } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ attempted: 1, checked: 1, pending: 0, failed: 0 });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

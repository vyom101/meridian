import { describe, expect, it, vi } from "vitest";
import { createGmailSchedulerHandler } from "../src/lib/gmail/scheduler";
describe("Gmail scheduler boundary", () => {
  it("is registered as a Vercel cron that sends the secret the route checks", async () => {
    const { readFileSync } = await import("node:fs");
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    // Every schedule runs at most once a day (the Hobby plan limit); together they check every four hours.
    const gmail = config.crons.filter((cron) => cron.path === "/api/cron/gmail");
    expect(gmail.map((cron) => cron.schedule)).toEqual(["5 0 * * *", "5 4 * * *", "5 8 * * *", "5 12 * * *", "5 16 * * *", "5 20 * * *"]);
    expect(config.crons.every((cron) => /^\d+ \d+ \* \* \*$/.test(cron.schedule))).toBe(true);
    // Vercel Cron sends `Authorization: Bearer ${CRON_SECRET}`, which is exactly what the handler accepts.
    const secret = "a-valid-private-scheduler-secret-more-than-32-bytes";
    const run = createGmailSchedulerHandler({ secret: () => secret, sync: async () => ({}) });
    expect((await run(new Request("https://app.example/api/cron/gmail", { headers: { authorization: `Bearer ${secret}` } }))).status).toBe(200);
  });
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

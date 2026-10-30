import { describe, expect, it } from "vitest";
import { dateTimeInput, dateTimeIso, changeDateTimeZone } from "../src/lib/workspace-dates";

describe("application dates across timezones", () => {
  it("round-trips an India interview without depending on the machine timezone", () => {
    expect(dateTimeIso("2026-11-21T10:00", "Asia/Kolkata")).toBe("2026-11-21T04:30:00.000Z");
    expect(dateTimeInput("2026-11-21T04:30:00.000Z", "Asia/Kolkata")).toBe("2026-11-21T10:00");
    expect(dateTimeInput("2026-11-21T04:30:00.000Z", "UTC")).toBe("2026-11-21T04:30");
  });
  it("preserves an intentionally empty deadline", () => {
    expect(dateTimeIso("", "UTC")).toBeNull();
    expect(dateTimeInput(null, "UTC")).toBe("");
  });
  it("rejects impossible calendar dates and unsupported zones", () => {
    expect(() => dateTimeIso("2026-02-30T10:00", "UTC")).toThrow(/date/i);
    expect(() => dateTimeIso("2026-11-21T10:00", "not-a-zone")).toThrow(/timezone/i);
  });
  it("does not silently change a nonexistent or ambiguous daylight-saving time", () => {
    expect(() => dateTimeIso("2026-03-08T02:30", "America/New_York")).toThrow(/does not exist/i);
    expect(() => dateTimeIso("2026-11-01T01:30", "America/New_York")).toThrow(/twice/i);
  });
  it("allows recovery to UTC while requiring review of unresolved local times", () => {
    expect(changeDateTimeZone("2026-11-01T01:30", "America/New_York", "UTC")).toEqual({ value: "2026-11-01T01:30", needsReview: true });
    expect(changeDateTimeZone("2026-11-21T10:00", "Asia/Kolkata", "UTC")).toEqual({ value: "2026-11-21T04:30", needsReview: false });
  });
});

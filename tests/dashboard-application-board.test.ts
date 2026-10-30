import { describe, expect, it } from "vitest";
import { groupApplicationsByLane } from "../src/components/dashboard/application-board";
import { filterApplications } from "../src/lib/dashboard/presentation";
import type { ApplicationStage, DashboardApplication } from "../src/lib/dashboard/types";

const application = (
  id: string,
  stage: ApplicationStage | null,
  channel: DashboardApplication["channel"] = "direct_off_campus",
): DashboardApplication => ({
  id, stage, channel, studentId: "student", studentName: "Aarav Mehta",
  collegeName: "Harbour", jobId: id, jobTitle: "Frontend Engineer",
  companyId: "company", companyName: "Aurora Labs", appliedVia: "direct_portal",
  location: "Mumbai", workPolicy: "hybrid", updatedAt: null, reason: null, cv: null,
});

describe("application board grouping", () => {
  it("places every stage and unset record exactly once without changing stage or source order", () => {
    const rows = [
      application("interview", "interview_scheduled"),
      application("unset", null),
      application("offer", "offer_received"),
      application("saved", "saved"),
      application("applied", "applied"),
      application("rejected", "rejected"),
      application("assessment", "oa_received"),
    ];
    const original = structuredClone(rows);
    const lanes = groupApplicationsByLane(rows);

    expect(lanes.map((lane) => [lane.id, lane.applications.map((row) => row.id)])).toEqual([
      ["saved", ["unset", "saved"]],
      ["in_motion", ["interview", "applied", "assessment"]],
      ["decisions", ["offer", "rejected"]],
    ]);
    const grouped = lanes.flatMap((lane) => lane.applications);
    expect(grouped).toHaveLength(rows.length);
    expect(new Set(grouped.map((row) => row.id)).size).toBe(rows.length);
    expect(grouped.every((row) => rows.includes(row))).toBe(true);
    expect(rows).toEqual(original);
    expect(lanes[0].applications[0].stage).toBeNull();
  });

  it("shows exactly the filtered list records, retaining empty lanes", () => {
    const rows = [
      application("match", "applied"),
      application("other-stage", "interview_scheduled"),
      application("other-channel", "applied", "on_campus_tpo"),
      { ...application("other-company", "applied"), companyName: "Harbour Systems" },
    ];
    const visible = filterApplications(rows, {
      query: "Aurora Frontend", stage: "applied", channel: "direct_off_campus",
    });
    const lanes = groupApplicationsByLane(visible);

    expect(lanes.flatMap((lane) => lane.applications)).toEqual(visible);
    expect(lanes.map((lane) => lane.applications.map((row) => row.id))).toEqual([
      [], ["match"], [],
    ]);
    expect(groupApplicationsByLane([]).map((lane) => lane.applications)).toEqual([[], [], []]);
  });
});

import type { ApplicationStage } from "../../lib/dashboard/types";

export type ApplicationLane = "saved" | "in_motion" | "decisions";

const stageLanes: Record<ApplicationStage, ApplicationLane> = {
  saved: "saved",
  applied: "in_motion",
  oa_received: "in_motion",
  interview_scheduled: "in_motion",
  offer_received: "decisions",
  rejected: "decisions",
};

export function groupApplicationsByLane<T extends { stage: ApplicationStage | null }>(
  applications: readonly T[],
) {
  const lanes: { id: ApplicationLane; title: string; applications: T[] }[] = [
    { id: "saved", title: "Saved", applications: [] },
    { id: "in_motion", title: "In motion", applications: [] },
    { id: "decisions", title: "Decisions", applications: [] },
  ];
  const byId = new Map(lanes.map((lane) => [lane.id, lane]));

  for (const application of applications) {
    const lane = application.stage === null ? "saved" : stageLanes[application.stage];
    byId.get(lane)!.applications.push(application);
  }

  return lanes;
}

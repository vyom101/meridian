import { expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DriveRequestDecision, DriveRequestForm } from "../src/components/campus/drive-request";
import type { CampusDrive, CampusWorkspace } from "../src/lib/campus/types";

// Test-only fixtures: fictional colleges and companies.
const workspace = (colleges: CampusWorkspace["colleges"]): CampusWorkspace => ({ role: "company", collegeName: "", drives: [], outreach: [], companies: [], contacts: [], colleges });
const onSaved = async () => undefined;

it("lets a recruiter pick a college, marking whether its placement team is on Placement", () => {
  const html = renderToStaticMarkup(h(DriveRequestForm, { workspace: workspace([{ name: "Example College", hasPlacementTeam: true }, { name: "Other College", hasPlacementTeam: false }]), onSaved }));
  expect(html).toContain("Example College · placement team on Placement");
  expect(html).toContain("Other College · placement team not on Placement yet");
  expect(html).toContain("Nothing is shown to students until they do");
  expect(html).toContain("Send request");
});

it("explains when no college can be asked yet", () => {
  expect(renderToStaticMarkup(h(DriveRequestForm, { workspace: workspace([]), onSaved }))).toContain("No colleges use Placement yet");
});

it("gives the placement team accept and decline buttons for a request", () => {
  const drive = { id: "d1", title: "Graduate Engineer", companyName: "Example Labs", status: "draft", requestedByCompany: true } as CampusDrive;
  const html = renderToStaticMarkup(h(DriveRequestDecision, { drive, onSaved }));
  expect(html).toContain("Example Labs asked for this drive.");
  expect(html).toContain("Accept and open to students");
  expect(html).toContain("Decline");
});

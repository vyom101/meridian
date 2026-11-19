import { generateReusableTailoredCv } from "../../../../lib/agents/cv-generator/server";
import { runScout, runCombinedScout } from "../../../../lib/agents/scout/server";
import { createDashboardCommandHandler, createDashboardCommandService } from "../../../../lib/dashboard/command";
import { createConfiguredDashboardCommandModel } from "../../../../lib/dashboard/command-model";
import { loadDashboard } from "../../../../lib/dashboard/server";
import { refreshJobsForAccount } from "../../../../lib/jobs/server";
import { loadApplicationResumeTarget } from "../../../../lib/application-workspace/target";
import { matchCandidates } from "../../../../lib/candidate-matching/server";
import { readPlacementIntelligence } from "../../../../lib/placement-intelligence/server";
import { campusProposalService } from "../../../../lib/campus/proposal-server";
import { saveOwnPreferences } from "../../../../lib/preferences/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Combined job + contact discovery runs several bounded web lookups.
export const maxDuration=300;

export const POST = createDashboardCommandHandler(createDashboardCommandService({
  load: loadDashboard,
  model: createConfiguredDashboardCommandModel(),
  scout: runScout,
  combinedScout: runCombinedScout,
  generateCvDraft: generateReusableTailoredCv,
  loadResumeTarget: loadApplicationResumeTarget,
  searchJobs: refreshJobsForAccount,
  matchCandidates,readIntelligence:readPlacementIntelligence,
  proposeCampus: campusProposalService.propose,
  savePreferences: saveOwnPreferences,
}));

import { requireWorkspaceSession } from "../../../../lib/auth/server";
import { createCampusProposalHandler } from "../../../../lib/campus/proposal-http";
import { campusProposalService } from "../../../../lib/campus/proposal-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = createCampusProposalHandler({ requireSession: requireWorkspaceSession, confirm: campusProposalService.confirm });

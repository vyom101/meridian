import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { buildPlacementIntelligence } from "./engine";
import { createPlacementIntelligenceStore } from "./store";
import { createPlacementIntelligenceHandler } from "./http";
import type { WorkspaceActor } from "../workspace/schemas";

export async function readPlacementIntelligence(actor:WorkspaceActor) {
  const current=await requireWorkspaceSession();
  if(current.userId!==actor.userId||current.role!==actor.role)throw new Error("Intelligence account changed.");
  return buildPlacementIntelligence(await createPlacementIntelligenceStore(getDb()).read(current));
}
export const placementIntelligenceHandler=createPlacementIntelligenceHandler({requireSession:requireWorkspaceSession,read:readPlacementIntelligence});

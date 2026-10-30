import "server-only";
import { getDb } from "../../db/client";
import { requireWorkspaceSession } from "../auth/server";
import { createLocalEmbeddingClient } from "./embeddings";
import { createCandidateMatchingService } from "./service";
import { createCandidateMatchingStore } from "./store";
import { createCandidateMatchingHandlers } from "./http";
import type { WorkspaceActor } from "../workspace/schemas";

export async function matchCandidates(actor:WorkspaceActor,input:unknown,onProgress?:(message:string)=>void) {
  const current=await requireWorkspaceSession();
  if(current.userId!==actor.userId||current.role!==actor.role)throw new Error("Matching account changed.");
  return createCandidateMatchingService({store:createCandidateMatchingStore(getDb()),embeddings:createLocalEmbeddingClient()}).match(current,input,onProgress);
}
export const candidateMatchingHandlers=createCandidateMatchingHandlers({requireSession:requireWorkspaceSession,match:matchCandidates});

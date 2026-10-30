import { candidateMatchRequestSchema, candidateMatchResponseSchema } from "./schemas";
import { DashboardError } from "../dashboard/read-model";
import { readWorkspaceJson, workspaceErrorResponse } from "../workspace/http";
import type { WorkspaceActor } from "../workspace/schemas";

export function createCandidateMatchingHandlers(dependencies:{requireSession():Promise<WorkspaceActor>;match(actor:WorkspaceActor,input:unknown):Promise<unknown>}) {
  return {async post(request:Request) {
    try {
      const actor=await dependencies.requireSession();
      if(actor.role!=="tpo"&&actor.role!=="company")throw new DashboardError("MATCH_FORBIDDEN","Open your placement or company workspace to match candidates.",403);
      const input=candidateMatchRequestSchema.parse(await readWorkspaceJson(request));
      const output=candidateMatchResponseSchema.parse(await dependencies.match(actor,input));
      return Response.json(output,{headers:{"Cache-Control":"private, no-store"}});
    }catch(error){return workspaceErrorResponse(error);}
  }};
}

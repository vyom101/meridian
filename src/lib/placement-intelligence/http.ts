import type { WorkspaceActor } from "../workspace/schemas";
import { DashboardError } from "../dashboard/read-model";
import { workspaceErrorResponse } from "../workspace/http";
import { placementIntelligenceSchema } from "./schemas";

export function createPlacementIntelligenceHandler(dependencies:{requireSession():Promise<WorkspaceActor>;read(actor:WorkspaceActor):Promise<unknown>}) {
  return async()=>{
    try {
      const actor=await dependencies.requireSession();
      if(actor.role!=="tpo"&&actor.role!=="company")throw new DashboardError("INTELLIGENCE_FORBIDDEN","Open your placement or company workspace for pipeline insights.",403);
      const output=placementIntelligenceSchema.parse(await dependencies.read(actor));
      return Response.json(output,{headers:{"Cache-Control":"private, no-store"}});
    }catch(error){return workspaceErrorResponse(error);}
  };
}

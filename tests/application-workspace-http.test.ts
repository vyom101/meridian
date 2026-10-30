import { expect, it, vi } from "vitest";
import { createApplicationWorkspaceHandlers } from "../src/lib/application-workspace/http";
import type { ApplicationWorkspaceStore } from "../src/lib/application-workspace/store";
import { ResumePdfError } from "../src/lib/resumes/pdf";
const id="40000000-0000-4000-8000-000000000001", versionId="50000000-0000-4000-8000-000000000001";
const post=(value:unknown,origin="https://app.example")=>new Request(`https://app.example/api/workspace/applications/${id}/resume`,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(value)});
function setup(role="student") {
 const store={read:vi.fn().mockResolvedValue({applicationId:id}),patch:vi.fn(),reviewResume:vi.fn().mockResolvedValue({canSave:true}),saveResume:vi.fn(),useResume:vi.fn(),readResumeVersion:vi.fn().mockResolvedValue({resume:{target_role:"Developer"},identity:{fullName:"Frozen Name"}})};
 const createPdf=vi.fn().mockResolvedValue(new Uint8Array([37,80,68,70]));
 return {store,createPdf,handlers:createApplicationWorkspaceHandlers({requireSession:async()=>({userId:id,role:role as "student"}),store:()=>store as unknown as ApplicationWorkspaceStore,createPdf})};
}
it("binds private operations to the current student and never accepts overrides",async()=>{
 const {handlers,store}=setup(); const result=await handlers.getWorkspace(id); expect(result.status).toBe(200); expect(result.headers.get("cache-control")).toBe("private, no-store");
 expect(store.read).toHaveBeenCalledWith({userId:id,role:"student"},id);
 expect((await handlers.postReview(post({resume:{},userId:versionId}),id)).status).toBe(400); expect(store.reviewResume).not.toHaveBeenCalled();
});
it("rejects role and cross-origin writes before invoking the store",async()=>{
 const wrong=setup("tpo"); expect((await wrong.handlers.getWorkspace(id)).status).toBe(403); expect(wrong.store.read).not.toHaveBeenCalled();
 const cross=setup(); expect((await cross.handlers.postReview(post({resume:{}},"https://evil.example"),id)).status).toBe(403); expect(cross.store.reviewResume).not.toHaveBeenCalled();
});
it("exports saved owned PDF data with safe attachment and private no-store headers",async()=>{
 const {handlers,createPdf}=setup(); const result=await handlers.getPdf(id,versionId);
 expect(result.status).toBe(200); expect(result.headers.get("content-type")).toBe("application/pdf"); expect(result.headers.get("content-disposition")).toContain("attachment;"); expect(result.headers.get("cache-control")).toBe("private, no-store");
 expect(createPdf).toHaveBeenCalledWith({target_role:"Developer"},{fullName:"Frozen Name"});
});
it("reports unsupported PDF characters explicitly",async()=>{
 const {handlers,createPdf}=setup(); createPdf.mockRejectedValue(new ResumePdfError("UNSUPPORTED_GLYPH","Unsupported resume character U+1F680."));
 const result=await handlers.getPdf(id,versionId); expect(result.status).toBe(422); expect(await result.json()).toMatchObject({error:{code:"RESUME_PDF_UNSUPPORTED_GLYPH",message:"Unsupported resume character U+1F680."}});
});

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect,it } from "vitest";
import { CvDraftActions } from "../src/components/workspace/cv-draft-actions";
it("offers explicit fresh generation, identifies reuse and disables duplicate requests",()=>{
 const html=renderToStaticMarkup(createElement(CvDraftActions,{draft:{reused:true,generatedAt:"2026-10-30T10:00:00.000Z"},pending:true,onGenerate:()=>{}}));
 expect(html).toContain("Reused private draft");expect(html).toContain("Generate a new version");expect(html).toMatch(/<button[^>]*disabled/);expect(html).toContain("does not save a reviewed version");
});
it("keeps source-based recovery disclosure beside the persistent editor",()=>{
 const html=renderToStaticMarkup(createElement(CvDraftActions,{draft:{reused:true,generatedAt:"2026-10-30T10:00:00.000Z",sourceOnly:true},pending:false,onGenerate:()=>{}}));
 expect(html).toContain("Source-based recovery draft");
 expect(html).toContain("review the conservative wording");
});

import { sql,type AnyColumn } from "drizzle-orm";
import { githubEvidenceSchema } from "../agents/cv-generator/schemas";
import type { z } from "zod";

export const repositorySummarySchema=githubEvidenceSchema.pick({name:true,html_url:true,description:true,readme_summary:true,languages:true,dependency_frameworks:true,commit_count:true});
export type RepositorySummary=z.infer<typeof repositorySummarySchema>;
/** Keep raw READMEs/manifests out of cohort queries and repeated cache checks. */
export function repositorySummaryProjection(column:AnyColumn) {
  return sql<RepositorySummary[]>`coalesce((select jsonb_agg(jsonb_build_object(
    'name', item->'name','html_url',item->'html_url','description',item->'description',
    'readme_summary',item->'readme_summary','languages',item->'languages',
    'dependency_frameworks',item->'dependency_frameworks','commit_count',item->'commit_count'
  ) order by repo_index) from jsonb_array_elements(case when jsonb_typeof(${column})='array' then ${column} else '[]'::jsonb end) with ordinality as repos(item,repo_index) where repo_index<=12),'[]'::jsonb)`;
}

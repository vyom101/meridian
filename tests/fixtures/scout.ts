export const scoutUserId = "11000000-0000-4000-8000-000000000001";
export const otherScoutUserId = "11000000-0000-4000-8000-000000000002";
export const scoutFilters = {
  company_name: null,
  company_location: "Mumbai", headcount_range: "10-20", work_policy: "hybrid", industry: "SaaS",
  seniority_level: null, is_alumni: null, college_name: null, person_location: null, use_my_college: false,
} as const;
export const noScoutFilters = {
  company_name: null,
  company_location: null, headcount_range: null, work_policy: null, industry: null,
  seniority_level: null, is_alumni: null, college_name: null, person_location: null, use_my_college: false,
} as const;
export function scoutSource(index = 1) {
  return { url: `https://acme${index}.example/team`, title: `Acme ${index} careers`,
    content: `Acme ${index} at acme${index}.example is a SaaS company in Mumbai with 10-20 employees and hybrid work. Priya ${index} is VP of Engineering at Acme ${index} in Mumbai. Her profile is https://www.linkedin.com/in/priya-${index}. Contact priya@acme${index}.example. Priya ${index} is an alumnus of Example College, class of 2024.` };
}
export function scoutBatch(index = 1) {
  const source = scoutSource(index);
  return {
    companies: [{ name: `Acme ${index}`, domain: `acme${index}.example`, headcount_range: "10-20", hq_location: "Mumbai", work_policy: "hybrid", industry_tags: ["SaaS"], evidence: [{ source_url: source.url, quote: source.content }] }],
    contacts: [{ company_domain: `acme${index}.example`, full_name: `Priya ${index}`, job_title: "VP of Engineering", seniority_level: "vp", email: `priya@acme${index}.example`, linkedin_url: `https://www.linkedin.com/in/priya-${index}`, location: "Mumbai", is_alumni: true, alumni_college_name: "Example College", alumni_graduation_year: 2024, evidence: [{ source_url: source.url, quote: source.content }] }],
  };
}

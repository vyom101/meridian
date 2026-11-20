export const PLACEMENT_ORIGIN = "https://placement-student-demo-jasondsouza27s-projects.vercel.app";
export const destinations = Object.freeze({
  home: "/",
  student: "/dashboard/student",
  tpo: "/dashboard/tpo",
  company: "/dashboard/company",
  privacy: "/privacy",
});

export function destinationUrl(key) {
  if (!Object.hasOwn(destinations, key)) throw new Error("Unknown Placement destination");
  return new URL(destinations[key], PLACEMENT_ORIGIN).href;
}

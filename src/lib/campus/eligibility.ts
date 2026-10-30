export type DriveEligibility = { eligible: boolean; reasons: string[] };

/** Same criteria are shown in the UI and enforced again inside a save transaction. */
export function campusEligibility(
  drive: { status: string; applicationDeadline: Date | string | null; minCgpa: string | number | null; graduationYears: number[] },
  student: { cgpa: string | number | null; graduationYear: number | null },
  now = new Date(),
): DriveEligibility {
  const reasons: string[] = [];
  if (drive.status !== "open") reasons.push(`This drive is ${drive.status}.`);
  if (drive.applicationDeadline && new Date(drive.applicationDeadline).getTime() <= now.getTime()) reasons.push("The application deadline has passed.");
  if (drive.minCgpa !== null) {
    if (student.cgpa === null) reasons.push("Add your CGPA to your saved profile to check eligibility.");
    else if (Number(student.cgpa) < Number(drive.minCgpa)) reasons.push(`This drive requires a CGPA of at least ${Number(drive.minCgpa)}.`);
  }
  if (drive.graduationYears.length && (student.graduationYear === null || !drive.graduationYears.includes(student.graduationYear))) {
    reasons.push(student.graduationYear === null ? "Add your graduation year to your saved profile to check eligibility." : `Eligible graduation years: ${drive.graduationYears.join(", ")}.`);
  }
  return { eligible: reasons.length === 0, reasons };
}

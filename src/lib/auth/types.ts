export type WorkspaceAccount = {
  userId: string;
  role: "student" | "tpo" | "company";
  companyId: string | null;
  fullName: string;
  email: string;
  collegeName: string;
  profileComplete: boolean;
  collegeSharing: boolean;
};

export type GoogleIdentity = { subject: string; email: string; fullName: string };

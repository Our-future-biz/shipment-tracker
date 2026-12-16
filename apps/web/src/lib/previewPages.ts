// Who sees the superadmin-only preview pages: superadmins. Pure, so it is tested without React.

export interface PreviewUser {
  role: string;
}

/** Whether `user` sees the superadmin-only preview pages: a superadmin. */
export const seesPreviewPages = (user: PreviewUser | null | undefined): boolean => user?.role === "superadmin";

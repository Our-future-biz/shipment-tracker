"use client";

import { useMemo } from "react";
import { useAuth } from "@/lib/auth/AuthContext";

/** The signed-in user as the menu reads them: the role. */
export function useNavUser(): { role: string } | null {
  const { user } = useAuth();
  const role = user?.role;
  return useMemo(() => (role ? { role } : null), [role]);
}

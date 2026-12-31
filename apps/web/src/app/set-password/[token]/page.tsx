"use client";

import { useParams } from "next/navigation";
import { SetPasswordForm } from "./SetPasswordForm";

// A handling agent's one-time link to set its own password: outside the sign-in (AppShell OPEN_PATHS).
export default function SetPasswordPage() {
  const { token } = useParams<{ token: string }>();
  return <SetPasswordForm token={token} />;
}

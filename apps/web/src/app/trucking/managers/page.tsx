"use client";

import { Suspense, type ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/lib/auth/AuthContext";
import { HINT } from "@/styles/ui";
import { isTruckingManager } from "../_lib/roles";
import { TruckingManagers } from "./_components/TruckingManagers";

// The frame of the Trucking module's own page (TruckingView).
const Frame = ({ children }: { children: ReactNode }) => (
  <div className="bg-slate-50 min-h-full px-8 py-6">
    <div className="max-w-[1400px] mx-auto">{children}</div>
  </div>
);

// The trucking managers' cockpit (Trucking → Managers). A plain user has no link to it and, opening
// the address by hand, is told so; the server refuses them too.
export default function TruckingManagersPage() {
  const { user } = useAuth();
  // Nothing until the user is known, so the cockpit's read never goes out for someone it then turns away.
  if (!user) return null;
  if (!isTruckingManager(user)) {
    return (
      <Frame>
        <PageHeader title="Managers" />
        <p className={`${HINT} m-0`}>This page is for managers.</p>
      </Frame>
    );
  }
  return (
    <Frame>
      <Suspense>
        <TruckingManagers />
      </Suspense>
    </Frame>
  );
}

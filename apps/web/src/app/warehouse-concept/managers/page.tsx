"use client";

import { PageHeader } from "@/components/PageHeader";
import { useAuth } from "@/lib/auth/AuthContext";
import { HINT } from "@/styles/ui";
import { isManager } from "../gate-log/_lib/gate";
import { ManagersCockpit } from "./_components/ManagersCockpit";

// The warehouse managers' cockpit (Warehouse Concept → Managers). A plain user has no menu item for it and,
// opening the address by hand, is told so instead of meeting load errors (group run 9 Dec, S26-800).
export default function WarehouseManagersPage() {
  const { user } = useAuth();
  // Nothing until the user is known, so the cockpit's reads never go out for someone it then turns away.
  if (!user) return null;
  if (!isManager(user)) {
    return (
      <div className="flex flex-col gap-3">
        <PageHeader title="Managers" />
        <p className={`${HINT} m-0`}>This page is for managers.</p>
      </div>
    );
  }
  return <ManagersCockpit />;
}

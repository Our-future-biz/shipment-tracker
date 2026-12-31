"use client";

import { useParams } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { useAuth } from "@/lib/auth/AuthContext";
import { usePlatformCompanies, usePlatformCompanyUsers } from "@/hooks/useUserAdmin";
import { useUserOrgUnits } from "@/hooks/useUserOrgUnits";
import { PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { UsersManager } from "../../../settings/_components/UsersManager";

export default function PlatformCompanyUsersPage() {
  const { user, company: workingCompany } = useAuth();
  const { companyId } = useParams<{ companyId: string }>();
  const { companies } = usePlatformCompanies();
  const cu = usePlatformCompanyUsers(companyId);
  // Departments and branches are read for the company the superadmin works as (their own, or the
  // one chosen in the company switcher), so they can be assigned only on that company's users.
  const isOwnCompany = companyId === (workingCompany?.id ?? user?.companyId);
  const orgUnits = useUserOrgUnits();

  if (user?.role !== "superadmin") {
    return <div className="p-6 text-sm text-slate-500">This area is restricted to platform administrators.</div>;
  }

  const company = companies.find((c) => c.id === companyId);

  return (
    <div className="p-6 max-w-4xl">
      <BackLink href="/platform/companies" className="mb-2">Companies</BackLink>
      <h1 className={`${PAGE_TITLE} mb-1`}>{company?.name ?? "Company"} — Users</h1>
      <p className={`${PAGE_SUBTITLE} mb-4`}>Manage users for this company as a platform administrator.</p>
      <UsersManager
        users={cu.users}
        isLoading={cu.isLoading}
        loadError={cu.error}
        onReload={cu.reload}
        // An agent's company is picked from the Customer Database of the company the superadmin works as.
        allowedRoles={isOwnCompany ? ["admin", "manager", "user", "warehouse", "agent"] : ["admin", "manager", "user", "warehouse"]}
        currentUserId={user?.id ?? ""}
        currentUserRole={user?.role ?? ""}
        orgUnits={isOwnCompany ? orgUnits : undefined}
        otherCompany={!isOwnCompany}
        createUser={cu.createUser}
        updateUser={cu.updateUser}
        deleteUser={cu.deleteUser}
        makePasswordLink={cu.makePasswordLink}
      />
    </div>
  );
}

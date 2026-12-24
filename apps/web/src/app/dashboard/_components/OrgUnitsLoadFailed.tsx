"use client";

import { LoadFailed } from "@/components/LoadFailed";
import { useBranches, useCountries, useDepartments } from "@/hooks/useOrgUnits";
import { apiErrorMessage } from "@/lib/api";

interface OrgUnitsLoadFailedProps {
  className?: string;
}

/**
 * Says which of the country, branch and department lists could not be read, with a way to read them again;
 * nothing while all are there. A field of a list that was not read offers "All" only, as if the organization
 * had none.
 */
export function OrgUnitsLoadFailed({ className }: OrgUnitsLoadFailedProps) {
  const countries = useCountries();
  const branches = useBranches();
  const departments = useDepartments();
  const failed = [
    { what: "countries", error: countries.error, refetch: countries.refetch },
    { what: "branches", error: branches.error, refetch: branches.refetch },
    { what: "departments", error: departments.error, refetch: departments.refetch },
  ].filter((list) => list.error);
  if (!failed.length) return null;
  return (
    <div className={className}>
      <LoadFailed
        what={`the ${failed.map((list) => list.what).join(", ")}`}
        error={apiErrorMessage(failed[0]!.error)}
        onRetry={() => failed.forEach((list) => void list.refetch())}
      />
    </div>
  );
}

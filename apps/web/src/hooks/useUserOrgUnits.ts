"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BRANCHES_KEY, COUNTRIES_KEY, DEPARTMENTS_KEY, useBranches, useDepartments, type Branch, type Department } from "./useOrgUnits";
import { usersKey } from "./useUsers";

/** The departments and branches users are placed in. A list that was not read has its `...Error`: it is empty, but says nothing. */
export interface UserOrgUnits {
  departments: Department[];
  branches: Branch[];
  departmentsLoading: boolean;
  branchesLoading: boolean;
  departmentsError: unknown;
  branchesError: unknown;
  /** Reads the lists that failed again. */
  retry: () => void;
}

export const useUserOrgUnits = (): UserOrgUnits => {
  const departments = useDepartments();
  const branches = useBranches();
  return {
    departments: departments.departments,
    branches: branches.branches,
    departmentsLoading: departments.isLoading,
    branchesLoading: branches.isLoading,
    departmentsError: departments.error,
    branchesError: branches.error,
    retry: () => {
      if (departments.error) void departments.refetch();
      if (branches.error) void branches.refetch();
    },
  };
};

/** Reads the users, departments, branches and countries again: what a notice's audience is chosen from and judged by. */
export const useReadAudienceAgain = () => {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [usersKey, DEPARTMENTS_KEY, BRANCHES_KEY, COUNTRIES_KEY]) void qc.invalidateQueries({ queryKey });
  }, [qc]);
};

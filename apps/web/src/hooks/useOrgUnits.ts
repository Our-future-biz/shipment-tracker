"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, services } from "@/lib/api/client";

export type Department = services.DepartmentInfo;
export type Branch = services.BranchInfo;

export interface BranchInput {
  name: string;
  countryCode: string;
  // The UN/LOCODE place of the branch's city.
  locationId: number;
}

// A UN/LOCODE place, as the city picker lists it.
export type Location = services.LocationInfo;

export const DEPARTMENTS_KEY = ["departments"];
export const BRANCHES_KEY = ["branches"];
export const COUNTRIES_KEY = ["countries"];
const LOCATIONS_KEY = "locations";

// All places of one country; nothing is fetched until a country is chosen. Reference data that
// does not change while the app runs, so it is fetched once per country.
export const useLocations = (countryCode: string | undefined) => {
  const query = useQuery({
    queryKey: [LOCATIONS_KEY, countryCode],
    queryFn: () => api.auth.locationList(countryCode!),
    enabled: !!countryCode,
    staleTime: Infinity,
  });
  return {
    locations: query.data?.locations ?? [],
    isLoading: query.isFetching,
    error: query.isLoadingError ? query.error : null,
    refetch: query.refetch,
  };
};

// Renaming or removing a unit changes what users and noticeboard posts display. All of it is read again after a
// refused write too (onSettled): one is refused when a colleague has just added, changed or removed the unit, and
// the page still shows it as it was.
const DEPENDENT_KEYS = [["company-users"], ["platform-company-users"], ["noticeboard"]];

const READ_AGAIN_MS = 5000;

/**
 * After a write: every list that shows it is read again. A write that went through waits for its own list, so its
 * dialog closes over the new row and an edit made right after starts from it; a list that can't be read, or takes
 * too long, holds nothing up. A refused write is told at once.
 */
export const readAgain = (qc: Pick<QueryClient, "invalidateQueries">, own: QueryKey, others: readonly QueryKey[]) => (_data: unknown, error: unknown) => {
  others.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));
  const read = qc.invalidateQueries({ queryKey: own }).catch(() => {});
  return error ? undefined : Promise.race([read, new Promise<void>((resolve) => setTimeout(resolve, READ_AGAIN_MS))]);
};

export const useDepartments = () => {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: DEPARTMENTS_KEY, queryFn: () => api.auth.departmentList() });
  const invalidate = readAgain(qc, DEPARTMENTS_KEY, DEPENDENT_KEYS);

  const create = useMutation({ mutationFn: (name: string) => api.auth.departmentCreate({ name }), onSettled: invalidate });
  const update = useMutation({
    mutationFn: ({ id, ...change }: { id: string } & controllers.DepartmentUpdateRequest) => api.auth.departmentUpdate(id, change),
    onSettled: invalidate,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.auth.departmentDelete(id), onSettled: invalidate });

  return {
    departments: query.data?.departments ?? [],
    isLoading: query.isLoading,
    /** Set when the list could not be read at all: an empty one then says nothing. */
    error: query.isLoadingError ? query.error : null,
    refetch: query.refetch,
    createDepartment: create.mutateAsync,
    updateDepartment: update.mutateAsync,
    deleteDepartment: remove.mutateAsync,
  };
};

export const useBranches = () => {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: BRANCHES_KEY, queryFn: () => api.auth.branchList() });
  // Its country may be what a colleague has just removed.
  const invalidate = readAgain(qc, BRANCHES_KEY, [COUNTRIES_KEY, ...DEPENDENT_KEYS]);

  const create = useMutation({ mutationFn: (input: BranchInput) => api.auth.branchCreate(input), onSettled: invalidate });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: controllers.BranchUpdateRequest }) => api.auth.branchUpdate(id, input),
    onSettled: invalidate,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.auth.branchDelete(id), onSettled: invalidate });

  return {
    branches: query.data?.branches ?? [],
    isLoading: query.isLoading,
    /** Set when the list could not be read at all: an empty one then says nothing. */
    error: query.isLoadingError ? query.error : null,
    refetch: query.refetch,
    createBranch: create.mutateAsync,
    updateBranch: update.mutateAsync,
    deleteBranch: remove.mutateAsync,
  };
};

export type Country = services.CountryInfo;

// The server takes the country's name from its own list.
export interface CountryInput {
  code: string;
}

export const useCountries = () => {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: COUNTRIES_KEY, queryFn: () => api.auth.countryList() });
  // A changed country is carried over to its branches, which users and posts display.
  const invalidate = readAgain(qc, COUNTRIES_KEY, [BRANCHES_KEY, ...DEPENDENT_KEYS]);

  const create = useMutation({ mutationFn: (input: CountryInput) => api.auth.countryCreate(input), onSettled: invalidate });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: controllers.CountryUpdateRequest }) => api.auth.countryUpdate(id, input),
    onSettled: invalidate,
  });
  const remove = useMutation({ mutationFn: (id: string) => api.auth.countryDelete(id), onSettled: invalidate });

  return {
    countries: query.data?.countries ?? [],
    isLoading: query.isLoading,
    /** The list could not be read: an empty one says nothing. */
    isError: query.isLoadingError,
    error: query.isLoadingError ? query.error : null,
    refetch: query.refetch,
    createCountry: create.mutateAsync,
    updateCountry: update.mutateAsync,
    deleteCountry: remove.mutateAsync,
  };
};

"use client";

import { useQuery, useMutation, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { services } from "@/lib/api/client";
import { BRANCHES_KEY, DEPARTMENTS_KEY, readAgain } from "./useOrgUnits";
import { usersKey } from "./useUsers";

export type ManagedUser = services.AuthUserInfo;
export type CompanyRow = services.CompanyInfo;

export interface NewUserInput {
  email: string;
  /** Needed, but for role "agent", which sets its own through a link. */
  password?: string;
  displayName?: string;
  role?: string;
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in the Customer Database. */
  agentCustomerId?: string | null;
}

export interface UpdateUserInput {
  displayName?: string;
  role?: string;
  password?: string;
  departmentId?: string | null;
  branchId?: string | null;
  /** Role "agent" only, and needed there: the agent's company in the Customer Database. */
  agentCustomerId?: string | null;
  /** The manager the user reports to; null clears it. */
  reportsToUserId?: string | null;
}

/**
 * For a write of a user: the admin list `key` is read again, and the list the pickers and person marks read
 * (useUsers), which would otherwise show the users before for its five minutes. The departments and branches
 * too: a colleague may have put somebody in one added since this page read them, or removed the one picked.
 */
export const readUserListsAgain = (qc: Pick<QueryClient, "invalidateQueries">, key: QueryKey) => ({
  onSettled: readAgain(qc, key, [usersKey, DEPARTMENTS_KEY, BRANCHES_KEY]),
});

// Company admin/manager managing their OWN company's users (company is implicit from token).
export const useCompanyUsers = () => {
  const qc = useQueryClient();
  const key = ["company-users"];
  const query = useQuery({ queryKey: key, queryFn: () => api.auth.usersList() });
  const afterWrite = readUserListsAgain(qc, key);

  const create = useMutation({ mutationFn: (input: NewUserInput) => api.auth.userCreate(input), ...afterWrite });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserInput }) => api.auth.userUpdate(id, input),
    ...afterWrite,
  });
  const passwordLink = useMutation({ mutationFn: (id: string) => api.auth.userPasswordLink(id), ...afterWrite });
  const remove = useMutation({ mutationFn: (id: string) => api.auth.userDelete(id), ...afterWrite });

  return {
    users: query.data?.users ?? [],
    isLoading: query.isLoading,
    /** Set when the users could not be read at all: an empty list then says nothing. */
    error: query.isLoadingError ? query.error : null,
    reload: () => void query.refetch(),
    createUser: create.mutateAsync,
    updateUser: update.mutateAsync,
    deleteUser: remove.mutateAsync,
    makePasswordLink: passwordLink.mutateAsync,
  };
};

export const platformCompaniesKey = ["platform-companies"] as const;

// Superadmin: list + provision companies.
export const usePlatformCompanies = () => {
  const qc = useQueryClient();
  const key = platformCompaniesKey;
  const query = useQuery({ queryKey: key, queryFn: () => api.auth.companyList() });

  const provision = useMutation({
    mutationFn: (params: {
      companyName: string;
      companySlug: string;
      adminEmail: string;
      adminPassword: string;
      adminName?: string;
    }) => api.auth.companyProvision(params),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  return {
    companies: query.data?.companies ?? [],
    isLoading: query.isLoading,
    /** Set when the companies could not be read at all: an empty list then says nothing. */
    error: query.isLoadingError ? query.error : null,
    reload: () => void query.refetch(),
    provisionCompany: provision.mutateAsync,
    isProvisioning: provision.isPending,
  };
};

// Superadmin: manage a specific company's users by id.
export const usePlatformCompanyUsers = (companyId: string) => {
  const qc = useQueryClient();
  const key = ["platform-company-users", companyId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.auth.companyUsersList(companyId),
    enabled: !!companyId,
  });
  // The company may be the one the superadmin works as, whose users the pickers list.
  const afterWrite = readUserListsAgain(qc, key);

  const create = useMutation({
    mutationFn: (input: NewUserInput) => api.auth.companyUserCreate(companyId, input),
    ...afterWrite,
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserInput }) =>
      api.auth.companyUserUpdate(companyId, id, input),
    ...afterWrite,
  });
  const passwordLink = useMutation({ mutationFn: (id: string) => api.auth.companyUserPasswordLink(companyId, id), ...afterWrite });
  const remove = useMutation({
    mutationFn: (id: string) => api.auth.companyUserDelete(companyId, id),
    ...afterWrite,
  });

  return {
    users: query.data?.users ?? [],
    isLoading: query.isLoading,
    /** Set when the users could not be read at all: an empty list then says nothing. */
    error: query.isLoadingError ? query.error : null,
    reload: () => void query.refetch(),
    createUser: create.mutateAsync,
    updateUser: update.mutateAsync,
    deleteUser: remove.mutateAsync,
    makePasswordLink: passwordLink.mutateAsync,
  };
};

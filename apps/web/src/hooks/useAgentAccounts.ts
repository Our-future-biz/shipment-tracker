"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { accountsOfAgent } from "@/lib/agentAccess";
import { useAuth } from "@/lib/auth/AuthContext";
import { usersKey, useUsers } from "./useUsers";

/** The accounts of a handling agent's company, from the company's users; `loaded` false says nothing about them yet. */
export function useAgentAccounts(customerId: string | null) {
  const { users, loaded } = useUsers();
  return { accounts: accountsOfAgent(users, customerId), loaded };
}

/** A manager deactivates an agent's accounts, one after another; the answer is how many could not be. */
export function useAgentAccountsDeactivate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const failed: unknown[] = [];
      for (const id of ids) await api.auth.userDelete(id).catch((err: unknown) => failed.push(err));
      return failed;
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: usersKey }), qc.invalidateQueries({ queryKey: ["company-users"] })]),
  });
}

/** The signed-in agent changes its password: this page goes on with the session in the answer, every other one ends. */
export function useOwnPassword() {
  const { renewSession } = useAuth();
  return useMutation({ mutationFn: (input: { current: string; next: string }) => api.auth.ownPassword(input), onSuccess: ({ token }) => renewSession(token) });
}

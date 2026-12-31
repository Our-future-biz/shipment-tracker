"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { publicApi } from "@/lib/api";

/** A handling agent's one-time link: whose account it is for, and the password set through it. Without the app's session. */
export function usePasswordLink(token: string) {
  const query = useQuery({ queryKey: ["password-link", token], queryFn: () => publicApi.auth.passwordLinkRead({ token }), retry: false, staleTime: Infinity, enabled: !!token });
  const use = useMutation({ mutationFn: (password: string) => publicApi.auth.passwordLinkUse({ token, password }) });
  return { link: query.data ?? null, isLoading: query.isLoading, error: query.error, refetch: query.refetch, use };
}

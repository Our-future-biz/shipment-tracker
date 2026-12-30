"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { DraftText } from "@/lib/customerDraft";

const PREF_KEY = "tracking-email-templates";
export type NoticeWordings = Record<string, DraftText>;

/** Each user's own wording of a customer notice, by kind and language, kept with their preferences. */
export function useNoticeWordings() {
  const queryClient = useQueryClient();
  const queryKey = ["user-prefs", PREF_KEY];
  const { data, isSuccess } = useQuery({ queryKey, queryFn: () => api.shipments.userPrefGet(PREF_KEY), staleTime: 5 * 60 * 1000 });
  const texts = useMemo<NoticeWordings>(() => {
    try {
      const parsed: unknown = data?.value ? JSON.parse(data.value) : {};
      return parsed && typeof parsed === "object" ? (parsed as NoticeWordings) : {};
    } catch {
      return {};
    }
  }, [data?.value]);
  const save = useMutation({
    mutationFn: (next: NoticeWordings) => api.shipments.userPrefSet(PREF_KEY, { value: JSON.stringify(next) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  return { texts, ready: isSuccess, save };
}

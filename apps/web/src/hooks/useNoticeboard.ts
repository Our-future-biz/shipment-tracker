"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { APIError, ErrCode, api, apiErrorMessage } from "@/lib/api";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import type { controllers, services } from "@/lib/api";
import { fileToDataUrl } from "@/lib/files";

export type Announcement = services.AnnouncementInfo;
export type AnnouncementAttachment = services.AnnouncementAttachmentInfo;
export type NoticeboardViewer = services.NoticeboardViewer;
export type NewAnnouncementInput = controllers.AnnouncementCreateRequest;
export type UpdateAnnouncementInput = controllers.AnnouncementUpdateRequest;

const KEY = ["noticeboard"];
// One stable empty list while loading, so effects keyed on the list do not re-run every render.
const NO_ANNOUNCEMENTS: Announcement[] = [];

export const useNoticeboard = () => {
  const qc = useQueryClient();
  // Polled so a colleague's new notice reaches the bell and the boards without a reload.
  useBellBeat(KEY, 15_000);
  const query = useQuery({ queryKey: KEY, queryFn: () => bellRead("noticeboard", () => api.auth.announcementList()) });
  const invalidate = () => qc.invalidateQueries({ queryKey: KEY });

  const create = useMutation({
    mutationFn: (input: NewAnnouncementInput) => api.auth.announcementCreate(input),
    onSuccess: invalidate,
    // It may be stored though its answer never came: the board then shows it.
    onError: () => void invalidate(),
  });
  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAnnouncementInput }) => api.auth.announcementUpdate(id, input),
    onSuccess: invalidate,
    // Refused as a colleague changed or deleted it since, or stored though its answer never came: the board then
    // shows it as it is now.
    onError: () => void invalidate(),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.auth.announcementDelete(id), onSuccess: invalidate });
  const attach = useMutation({
    mutationFn: async ({ id, file }: { id: string; file: File }) =>
      api.auth.announcementAttachmentCreate(id, {
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
        fileData: await fileToDataUrl(file),
      }),
    onSuccess: invalidate,
  });
  const detach = useMutation({ mutationFn: (id: string) => api.auth.announcementAttachmentDelete(id), onSuccess: invalidate });
  const markRead = useMutation({
    // Said with the text it was pressed under: one changed since, for everyone to read again, stays unread.
    mutationFn: ({ id, announcedAt }: Pick<Announcement, "id" | "announcedAt">) => api.auth.announcementMarkRead(id, { announcedAt }),
    onSuccess: invalidate,
    // Refused as it was changed or deleted: the board then shows it as it is now.
    onError: () => void invalidate(),
  });

  return {
    announcements: query.data?.announcements ?? NO_ANNOUNCEMENTS,
    /** How many there are for the reader in all; the list holds the newest of them. */
    total: query.data?.total ?? 0,
    /** The list as it is this moment, for what runs between two renders (right after a save). */
    currentAnnouncements: () => qc.getQueryData<controllers.AnnouncementListResponse>(KEY)?.announcements ?? NO_ANNOUNCEMENTS,
    viewer: query.data?.viewer,
    // The list has arrived at least once; a failed first request leaves this false.
    hasLoaded: query.data !== undefined,
    // Nothing to show because the request failed (a failed refresh keeps the old list).
    isError: query.isError && query.data === undefined,
    /** Why, in words (LoadFailed). */
    loadError: query.isLoadingError ? apiErrorMessage(query.error) : null,
    // The list shown is an old one: it was read once, and reading it again fails (or waits for the network).
    isStale: query.data !== undefined && (query.isRefetchError || query.fetchStatus === "paused"),
    /** When the list shown was read. */
    loadedAt: query.dataUpdatedAt,
    // The server no longer gives this account a noticeboard (it was made a warehouse one).
    isRefused: query.error instanceof APIError && query.error.code === ErrCode.PermissionDenied,
    reload: () => void query.refetch(),
    createAnnouncement: create.mutateAsync,
    updateAnnouncement: update.mutateAsync,
    deleteAnnouncement: remove.mutateAsync,
    addAttachment: attach.mutateAsync,
    removeAttachment: detach.mutateAsync,
    markRead: markRead.mutateAsync,
  };
};

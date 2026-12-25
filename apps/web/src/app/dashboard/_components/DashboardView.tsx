"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Input } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import { LoadFailed } from "@/components/LoadFailed";
import { PageHeader } from "@/components/PageHeader";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ListCapNotice } from "@/components/ListCapNotice";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { useToast } from "@/lib/toast";
import { useNoticeboard } from "@/hooks/useNoticeboard";
import type { Announcement } from "@/hooks/useNoticeboard";
import { useBranches, useCountries, useDepartments } from "@/hooks/useOrgUnits";
import { formatNoticeTime } from "@/lib/date";
import { countriesOfBranches, stillThere } from "../_lib/branches";
import { filterNotices, hasFilters } from "../_lib/noticeFilters";
import type { NoticeFilters } from "../_lib/noticeFilters";
import { NoticeFiltersBar } from "./NoticeFiltersBar";
import { NoticeBoardCard } from "./NoticeBoardCard";
import { NoticeDetailModal } from "./NoticeDetailModal";
import { NoticePostModal } from "./NoticePostModal";
import type { NoticePostTarget } from "./NoticePostModal";

const POSTING_ROLES = ["superadmin", "admin", "manager"];

export function DashboardView() {
  const toast = useToast();
  const { user, refreshUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    announcements,
    currentAnnouncements,
    total,
    viewer,
    hasLoaded,
    isError,
    isStale,
    isRefused,
    loadedAt,
    loadError,
    reload,
    createAnnouncement,
    updateAnnouncement,
    deleteAnnouncement,
    addAttachment,
    removeAttachment,
    markRead,
  } = useNoticeboard();
  // The open notice is looked up in the live list, so the dialog follows edits made
  // elsewhere and closes when the notice leaves the reader's board.
  const [openId, setOpenId] = useState<string | null>(null);
  const openPost = (openId && announcements.find((a) => a.id === openId)) || null;
  // The post dialog gets a new key for every opening, which gives it a fresh form.
  const [postDialog, setPostDialog] = useState<{ key: number; target: NoticePostTarget | null }>({ key: 0, target: null });
  // The notice stays set while the confirmation animates out, so its text does not change.
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Blocks a second click that lands before the button has re-rendered as busy.
  const deleteRunning = useRef(false);

  // ?notice=<id> (from the notification bell) opens that notice, then drops out of the
  // URL so the dialog can be closed and the same link used again.
  const noticeParam = searchParams.get("notice");
  const handledParam = useRef<string | null>(null);
  useEffect(() => {
    if (!noticeParam) {
      handledParam.current = null;
      return;
    }
    // Once per link: the list refreshes while the URL is still being rewritten.
    if (!hasLoaded || handledParam.current === noticeParam) return;
    handledParam.current = noticeParam;
    if (announcements.some((a) => a.id === noticeParam)) setOpenId(noticeParam);
    else toast.info("This notice is no longer available");
    router.replace(pathname, { scroll: false });
  }, [noticeParam, hasLoaded, announcements, router, pathname, toast]);

  // The open notice left the reader's board: someone deleted it, or the reader or the organization
  // changed and it is no longer addressed to them. The list does not say which.
  useEffect(() => {
    if (!openId || !hasLoaded || openPost) return;
    setOpenId(null);
    toast.info("This notice is no longer on your board: it was deleted, or is no longer addressed to you");
  }, [openId, hasLoaded, openPost, toast]);

  // A notice counts as read only once the reader confirms it with the Read button in the detail;
  // opening and closing it leaves it unread.
  const handleCloseDetail = () => setOpenId(null);

  // By the role as the server knows it now; until the list is here, by the one the page was opened with.
  const roleCanPost = !!user && POSTING_ROLES.includes(user.role);
  // (a server from before it said so counts as "not here").
  const canPost = viewer?.canPost ?? roleCanPost;
  // The role was changed while the page is open: the rest of the app (and a warehouse account's own screens)
  // goes by the user, so the user is read again.
  const roleChanged = isRefused || (!!user && canPost !== roleCanPost);
  useEffect(() => {
    if (roleChanged) void refreshUser();
  }, [roleChanged, refreshUser]);

  const [chosenFilters, setFilters] = useState<NoticeFilters>({});
  const [posted, setPosted] = useState(0);
  const { branches, isLoading: branchesLoading, error: branchesError } = useBranches();
  const { countries, isLoading: countriesLoading, error: countriesError } = useCountries();
  const { departments, isLoading: departmentsLoading, error: departmentsError } = useDepartments();
  const filters: NoticeFilters = {
    ...chosenFilters,
    countryCodes: stillThere(chosenFilters.countryCodes, countries.map((c) => c.code), !countriesLoading && !countriesError),
    branchIds: stillThere(chosenFilters.branchIds, branches.map((b) => b.id), !branchesLoading && !branchesError),
    departmentIds: stillThere(chosenFilters.departmentIds, departments.map((d) => d.id), !departmentsLoading && !departmentsError),
  };
  const matching = (notices: Announcement[]) => filterNotices(notices, filters, countriesOfBranches(branches, filters.branchIds ?? []));
  const shownNotices = matching(announcements);
  const whyNotShown = (id: string) => {
    const notice = currentAnnouncements().find((a) => a.id === id);
    return notice && !matching([notice]).length ? ". It is not listed now: it does not match the search or filters above the board." : "";
  };
  const filtered = hasFilters(filters);
  // Until the list has arrived or failed — including while the request is held back offline.
  const isLoading = !hasLoaded && !isError;

  const openPostDialog = (target: NoticePostTarget) => setPostDialog((d) => ({ key: d.key + 1, target }));

  const handleDelete = async () => {
    if (!deleteTarget || deleteRunning.current) return;
    deleteRunning.current = true;
    setDeleting(true);
    try {
      await deleteAnnouncement(deleteTarget.id);
      toast.success("Notice deleted");
    } catch (err) {
      // A colleague was faster: it is gone, as was wanted.
      if ((err as { status?: number }).status === 404) {
        toast.info("The notice had already been deleted");
        reload();
      } else toast.error(`Failed to delete the notice: ${apiErrorMessage(err)}`);
    } finally {
      deleteRunning.current = false;
      setDeleting(false);
      setDeleteOpen(false);
    }
  };

  const emptyText: ReactNode = loadError ? (
    <LoadFailed what="the notices" error={loadError} onRetry={reload} />
  ) : filtered ? (
    "No notices match the search or filters."
  ) : (
    "No notices."
  );

  return (
    <div className="bg-slate-50 min-h-full p-6">
      <div className="max-w-[1400px] mx-auto">
        <PageHeader title="Dashboard" />
        {/* One board: every notice addressed to the reader, each tagged with whom it is for. */}
        <NoticeBoardCard
          title="Noticeboard"
          posts={shownNotices}
          headerExtra={
            // The set-off before the search gives way first where the header is narrow; below 1024 px it is gone.
            <div className="flex w-full min-w-0 justify-center max-lg:justify-start">
              <span aria-hidden className="basis-112 shrink-[999] max-lg:hidden" />
              <Input
                placeholder="Search notices..."
                aria-label="Search notices"
                prefix={<SearchOutlined className="text-slate-400" />}
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                allowClear
                className="!w-80 min-w-0"
              />
            </div>
          }
          firstPageFor={JSON.stringify([filters, posted])}
          toolbar={
            <>
              {isStale && (
                <p role="alert" className="mx-2 mt-1 mb-2 text-[13px] text-amber-700">
                  The notices could not be read again since {formatNoticeTime(new Date(loadedAt).toISOString())}: newer ones may be missing.{" "}
                  <Button size="small" onClick={reload}>
                    Retry
                  </Button>
                </p>
              )}
              <ListCapNotice shown={announcements.length} total={total} noun="notices" hint="older ones are not on the board, and the search does not find them" />
              <NoticeFiltersBar value={filters} onChange={setFilters} shown={shownNotices.length} total={announcements.length} />
            </>
          }
          isLoading={isLoading}
          emptyText={emptyText}
          showTarget
          canPost={canPost}
          onPost={() => openPostDialog("new")}
          onOpen={(post) => setOpenId(post.id)}
          onEdit={(post) => openPostDialog({ post })}
          onDelete={(post) => {
            setDeleteTarget(post);
            setDeleteOpen(true);
          }}
        />
      </div>

      {/* An unread notice is left only by confirming it was read; any other has Close. Edit and Delete are in the table's row menu. */}
      <NoticeDetailModal
        post={openPost}
        onClose={handleCloseDetail}
        onConfirmRead={markRead}
      />
      <NoticePostModal
        key={postDialog.key}
        target={postDialog.target}
        onClose={() => setPostDialog((d) => ({ ...d, target: null }))}
        whyNotShown={whyNotShown}
        onCreate={async (input) => {
          const created = await createAnnouncement(input);
          setPosted((n) => n + 1);
          return created;
        }}
        onUpdate={updateAnnouncement}
        onAddAttachment={addAttachment}
        onRemoveAttachment={removeAttachment}
      />
      <ConfirmModal
        open={deleteOpen}
        onClose={() => {
          if (!deleting) setDeleteOpen(false);
        }}
        onConfirm={handleDelete}
        loading={deleting}
        cancelDisabled={deleting}
        title="Delete notice"
        description={`Delete "${deleteTarget?.title}"? It disappears from the board for everyone.`}
        confirmLabel="Delete"
        danger
      />
    </div>
  );
}

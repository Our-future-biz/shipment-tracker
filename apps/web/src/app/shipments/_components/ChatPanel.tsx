"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { Drawer, Input, Popconfirm, Tooltip } from "antd";
import type { TextAreaRef } from "antd/es/input/TextArea";
import { SendOutlined, DeleteOutlined, PaperClipOutlined, DownloadOutlined, CloseOutlined, StrikethroughOutlined } from "@ant-design/icons";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage, apiFileUrl } from "@/lib/api";
import { useFilePreview, type PreviewSource } from "@/hooks/useFilePreview";
import { LoadFailed } from "@/components/LoadFailed";
import { PreviewButton } from "@/components/PreviewButton";
import { useAuth, useCanDeleteAnyChatMessage, useCanManageDocuments } from "@/lib/auth/AuthContext";
import { ConfirmModal } from "@/components/ConfirmModal";
import { messageFilesQuestion } from "@/hooks/useDocumentQuestion";
import { READING_SHIPMENT } from "@/lib/documentQuestions";
import { useUsers } from "@/hooks/useUsers";
import { offeredUsers } from "@/lib/people";
import { formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { fileToBase64, formatFileSize, withoutEmptyFiles } from "@/lib/files";
import { shipmentAttachmentsKey } from "@/hooks/useShipmentAttachments";
import { mentionMatchesOf, rankByUse } from "../_lib/mentionOptions";
import { Pill } from "@/components/Pill";
import { BTN_PRIMARY, HINT, ICON_BTN_GHOST, REF } from "@/styles/ui";
import { leftAfterSending } from "../_lib/chatDraft";
import { chatFileIds } from "../_lib/chatFiles";

// An internal conversation, laid out like a messaging app: colleagues on the left with avatar,
// name and time, own messages on the right in indigo with a read tick, files as cards under the
// message they were sent with, and a separator for each day. Typing @ offers colleagues to tag (the
// three used most in this chat, or those matching what follows the @); a tagged colleague gets a
// notification. The same panel serves a shipment's chat (ChatPanel) and
// a quote's (QuoteChatPanel); what differs is where the messages come from (ChatSource).
// The writer can pull a message back for 2 minutes; after that they can only cross it out, and only
// an admin or a superadmin can still delete it. The server decides (lib/chatRule); this follows it.

/** How long the writer can pull a message back after sending it. */
const CHAT_PULL_BACK_MS = 2 * 60 * 1000;

/** One message as the panel shows it (the shipments' and the quotes' messages both are). */
export interface ChatMessage {
  id: string;
  authorId: string;
  authorName: string;
  message: string;
  createdAt: string;
  attachments: { id: string; fileName: string; fileSize: number; fileType: string; contentUrl: string }[];
  /** On the reader's own messages: a colleague has opened the chat since it was sent. */
  readByOthers: boolean;
  /** When its writer crossed it out; null while it stands. */
  struckAt: string | null;
  /** A quote's chat: the Sales Reference it was written on, when the thread spans revisions. */
  quoteNumber?: string;
}

/** Where a chat's messages come from and go to. */
export interface ChatSource {
  /** The query key of the message list. */
  key: readonly unknown[];
  list: () => Promise<ChatMessage[]>;
  send: (input: { message: string; files: File[]; mentionedUserIds: string[] }) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  /** What goes with a message's files when it is deleted, said before; left out where they stay. */
  filesQuestion?: (files: ChatMessage["attachments"]) => Promise<string>;
  strike: (id: string) => Promise<unknown>;
  markRead: () => Promise<unknown>;
  /** Other lists to refresh: after a message was sent (with files or not), deleted, or the chat read. */
  refresh?: (what: "sent" | "sentFiles" | "deleted" | "read") => void;
  /** The empty chat's line. */
  emptyText: string;
  /** Shows the Sales Reference a message was written on (a quote thread spanning revisions). */
  showQuoteNumber?: boolean;
}

type Comment = ChatMessage;

export const initials = (name: string) =>
  name
    .split(/[\s.@_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";

// A stable colour per author, so the same colleague always reads the same way.
const AUTHOR_TONES = [
  "bg-indigo-100 text-indigo-700",
  "bg-emerald-100 text-emerald-700",
  "bg-amber-100 text-amber-700",
  "bg-sky-100 text-sky-700",
  "bg-rose-100 text-rose-700",
  "bg-violet-100 text-violet-700",
];
export const toneFor = (id: string) => AUTHOR_TONES[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AUTHOR_TONES.length]!;

const dayKey = (iso: string) => new Date(iso).toDateString();
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return formatDate(iso);
};
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// Coloured file-type badge, by extension.
const FILE_KINDS: { exts: string[]; label: string; tone: string }[] = [
  { exts: ["pdf"], label: "PDF", tone: "bg-red-600" },
  { exts: ["xls", "xlsx", "csv"], label: "XLS", tone: "bg-emerald-600" },
  { exts: ["doc", "docx"], label: "DOC", tone: "bg-indigo-600" },
  { exts: ["jpg", "jpeg", "png", "gif", "webp", "heic"], label: "IMG", tone: "bg-indigo-600" },
];
const FileBadge = ({ fileName }: { fileName: string }) => {
  const ext = (fileName.split(".").pop() ?? "").toLowerCase();
  const kind = FILE_KINDS.find((k) => k.exts.includes(ext)) ?? { label: "FILE", tone: "bg-slate-400" };
  return (
    <span className={`shrink-0 flex items-center justify-center w-8 h-9 rounded-md text-[10px] font-bold text-white ${kind.tone}`}>
      {kind.label}
    </span>
  );
};

interface Colleague {
  id: string;
  name: string;
}

// The "@query" being typed right before the caret, if any. Names can contain a space,
// so the query runs to the caret; it stops being a mention once nobody matches.
const mentionQueryAt = (text: string, caret: number) => {
  const m = /(?:^|\s)@([^@\n]{0,40})$/.exec(text.slice(0, caret));
  return m ? { query: m[1]!, start: caret - m[1]!.length - 1 } : null;
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// One tick = sent, two indigo ticks = a colleague has opened the chat since.
const ReadTicks = ({ read }: { read: boolean }) => (
  <Tooltip title={read ? "Read" : "Sent"}>
    <svg width="16" height="10" viewBox="0 0 16 10" fill="none" className={read ? "text-indigo-600" : "text-slate-400"} aria-label={read ? "Read" : "Sent"}>
      <path d="M1 5.5 4 8.5 10 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {read && <path d="M7.5 8.5 8 9 15 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  </Tooltip>
);

/** A shipment's chat messages: one query for the chat and for the Communication card of the shipment's Alerts tab. */
export const shipmentChatQuery = (shipmentId: string) => ({
  queryKey: ["comments", shipmentId] as const,
  queryFn: async (): Promise<ChatMessage[]> => (await api.shipments.commentList(shipmentId)).comments,
});

// A shipment's chat: its messages, files kept as ordinary shipment documents.
export const ChatPanel = ({ shipmentId }: { shipmentId: string }) => {
  const queryClient = useQueryClient();
  // Only then the server deletes a message's files with it: they are the shipment's documents, customs' approval and all.
  const filesGo = useCanManageDocuments();
  const source = useMemo<ChatSource>(() => {
    // The files of a message that could not be sent, already in Documents: sent again, it takes those.
    const uploaded = new Map<File, string>();
    return {
      key: shipmentChatQuery(shipmentId).queryKey,
      list: shipmentChatQuery(shipmentId).queryFn,
      // Files are stored as ordinary shipment documents first, then tied to the message.
      // authorId is derived server-side from the authenticated user.
      send: async ({ message, files, mentionedUserIds }) => {
        const attachmentIds = await chatFileIds(
          files,
          uploaded,
          async (file) => {
            const { attachment } = await api.shipments.attachmentCreate(shipmentId, {
              fileName: file.name,
              fileSize: file.size,
              fileType: file.type,
              contentBase64: await fileToBase64(file),
            });
            return attachment.id;
          },
          async () => (await api.shipments.attachmentList(shipmentId)).attachments.map((a) => a.id),
        );
        const sent = await api.shipments.commentCreate(shipmentId, { message, attachmentIds, mentionedUserIds });
        files.forEach((file) => uploaded.delete(file));
        return sent;
      },
      remove: (id) => api.shipments.commentDelete(shipmentId, id),
      filesQuestion: filesGo ? (sent) => messageFilesQuestion(queryClient, shipmentId, sent) : undefined,
      strike: (id) => api.shipments.commentStrike(shipmentId, id),
      markRead: () => api.shipments.commentMarkRead(shipmentId),
      refresh: (what) => {
        // Reading clears both the unread badge and any mention notifications for this shipment.
        if (what === "read") queryClient.invalidateQueries({ queryKey: ["shipment-comments"] });
        if (what === "sent" || what === "sentFiles") queryClient.invalidateQueries({ queryKey: ["shipment-comments", "unread"] });
        // A message's files are shipment documents too, so the document lists change with it, and the shipment's Customs Status.
        if (what === "sentFiles" || what === "deleted") {
          queryClient.invalidateQueries({ queryKey: shipmentAttachmentsKey(shipmentId) });
          queryClient.invalidateQueries({ queryKey: ["shipments"] });
        }
      },
      emptyText: "No messages yet — write the first update for this shipment.",
    };
  }, [shipmentId, queryClient, filesGo]);
  return <ChatThread source={source} />;
};

/**
 * A shipment's chat in a side drawer, wherever it is opened from (the Shipments list, the shipment's
 * Alerts tab); opening it marks it read.
 */
export function ShipmentChatDrawer({ shipment, onClose }: { shipment: { id: string; jobNumber: string } | null; onClose: () => void }) {
  return (
    <Drawer
      open={!!shipment}
      onClose={onClose}
      width={460}
      destroyOnHidden
      classNames={{ body: "!p-0" }}
      title={shipment?.jobNumber ? `Chat — ${shipment.jobNumber}` : "Chat"}
    >
      {shipment && <ChatPanel shipmentId={shipment.id} />}
    </Drawer>
  );
}

export const ChatThread = ({ source }: { source: ChatSource }) => {
  const { user } = useAuth();
  const canDeleteAny = useCanDeleteAnyChatMessage();
  const toast = useToast();
  const filePreview = useFilePreview();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // Colleagues picked from the @ list for the message being written.
  const [tagged, setTagged] = useState<Colleague[]>([]);
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const { users } = useUsers();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<TextAreaRef>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading, isLoadingError, error, refetch } = useQuery({
    queryKey: source.key,
    queryFn: source.list,
    refetchInterval: 10000,
  });

  const sendMessage = useMutation({
    mutationFn: async ({ typed, attach }: { typed: string; attach: File[] }) => {
      const text = typed.trim();
      // A colleague counts as tagged only while their @name is still in the text.
      const mentionedUserIds = tagged.filter((t) => text.includes(`@${t.name}`)).map((t) => t.id);
      return source.send({ message: text, files: attach, mentionedUserIds });
    },
    onSuccess: (_res, { typed, attach }) => {
      queryClient.invalidateQueries({ queryKey: source.key });
      source.refresh?.(attach.length > 0 ? "sentFiles" : "sent");
      // Only what was sent goes: a next message begun while this one was on its way stays. A colleague tagged in the
      // one sent counts in the next only if its text names them (mutationFn), so the tags need no clearing.
      setMessage((now) => leftAfterSending(now, typed));
      setFiles((prev) => prev.filter((f) => !attach.includes(f)));
    },
    onError: (e) => toast.error(`Failed to send message: ${apiErrorMessage(e)}`),
  });

  const deleteComment = useMutation({
    mutationFn: (commentId: string) => source.remove(commentId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: source.key });
      // The message's files go with it.
      source.refresh?.("deleted");
    },
    onError: (e) => toast.error(`Failed to delete message: ${apiErrorMessage(e)}`),
  });

  // A message whose files go with it, as it is asked about; `text` is null while the shipment is read.
  const [removing, setRemoving] = useState<{ id: string; text: string | null } | null>(null);
  const askRemove = async (c: Comment) => {
    const opened = { id: c.id, text: null };
    setRemoving(opened);
    const text = await source.filesQuestion!(c.attachments);
    // Not when it was closed, or another message asked about, meanwhile.
    setRemoving((now) => (now === opened ? { id: c.id, text } : now));
  };

  const strikeComment = useMutation({
    mutationFn: (commentId: string) => source.strike(commentId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: source.key }),
    onError: (e) => toast.error(`Failed to cross out the message: ${apiErrorMessage(e)}`),
  });

  const comments = useMemo(() => data ?? [], [data]);

  // A message's Delete gives way to crossing it out the moment its 2 minutes are up.
  useEffect(() => {
    const ends = comments
      .filter((c) => c.authorId === user?.id)
      .map((c) => Date.parse(c.createdAt) + CHAT_PULL_BACK_MS)
      .filter((end) => end > now);
    if (!ends.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, Math.min(...ends) - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [comments, now, user?.id]);

  // Opening the chat (and anything arriving while it is open) counts as read.
  const keyText = JSON.stringify(source.key);
  useEffect(() => {
    source
      .markRead()
      .then(() => source.refresh?.("read"))
      .catch(() => {
        // Not fatal — the badge just stays until the next time the chat is opened.
      });
    // The source is rebuilt with its key; reading again follows the key and new messages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyText, comments.length]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [comments.length]);

  const colleagues = useMemo<Colleague[]>(
    // A warehouse account is not offered for a tag: it can never open the chat (Test Council S4-Q4).
    () => offeredUsers(users).filter((u) => u.id !== user?.id).map((u) => ({ id: u.id, name: u.displayName || u.email })),
    [users, user?.id],
  );

  // The @ list: open while an "@query" sits before the caret and someone matches it.
  const mention = mentionDismissed ? null : mentionQueryAt(message, caret);
  const mentionQuery = mention?.query.toLowerCase() ?? "";
  // A finished name followed by a space is done — don't keep offering longer namesakes.
  const mentionDone = /\s$/.test(mentionQuery) && colleagues.some((c) => c.name.toLowerCase() === mentionQuery.trimEnd());
  // A bare @ offers the three colleagues used most in this chat; typing searches them all. Ranked
  // once per change of the chat, not on every keystroke.
  const rankedColleagues = useMemo(() => rankByUse(colleagues, comments), [colleagues, comments]);
  const mentionMatches = mention && !mentionDone ? mentionMatchesOf(rankedColleagues, mentionQuery) : [];
  const mentionOpen = mentionMatches.length > 0;

  const pickMention = (c: Colleague) => {
    if (!mention) return;
    const before = `${message.slice(0, mention.start)}@${c.name} `;
    setMessage(before + message.slice(caret));
    setTagged((t) => (t.some((x) => x.id === c.id) ? t : [...t, c]));
    setCaret(before.length);
    setMentionIndex(0);
    // Put the caret right after the inserted name once the new text has rendered.
    requestAnimationFrame(() => {
      const el = inputRef.current?.resizableTextArea?.textArea;
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };

  // @Name of any colleague (or yourself) is shown highlighted in a message.
  const mentionPattern = useMemo(() => {
    const names = users.map((u) => u.displayName || u.email).filter(Boolean).sort((a, b) => b.length - a.length);
    return names.length ? new RegExp(`(@(?:${names.map(escapeRegExp).join("|")}))`, "g") : null;
  }, [users]);
  const withMentions = (text: string, isMe: boolean) =>
    mentionPattern
      ? text.split(mentionPattern).map((part, i) =>
          i % 2 === 1 ? (
            <span key={i} className={`font-semibold ${isMe ? "text-white underline decoration-white/50" : "text-indigo-700"}`}>
              {part}
            </span>
          ) : (
            part
          ),
        )
      : text;

  const canSend = (!!message.trim() || files.length > 0) && !sendMessage.isPending;

  const handleSend = () => {
    if (!canSend) return;
    sendMessage.mutate({ typed: message, attach: files });
  };

  // A file of the chat for the app's preview. Its link lasts an hour, in a quote's chat 5 minutes; an expired one is renewed by
  // reading the messages again.
  const fileSource = (a: Comment["attachments"][number]): PreviewSource => ({
    fileName: a.fileName,
    contentUrl: a.contentUrl,
    fileType: a.fileType,
    refreshUrl: async () =>
      (await queryClient.fetchQuery({ queryKey: source.key, queryFn: source.list, staleTime: 0 }))
        .flatMap((c) => c.attachments)
        .find((f) => f.id === a.id)?.contentUrl,
  });

  const fileCard = (a: Comment["attachments"][number]) => (
    <div key={a.id} className="flex items-center gap-3 w-64 max-w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
      <FileBadge fileName={a.fileName} />
      <a
        href={apiFileUrl(a.contentUrl)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={filePreview.previewOnClick(fileSource(a))}
        title={a.fileName}
        className="flex-1 min-w-0 !text-slate-900 hover:!text-indigo-600"
      >
        <span className="block text-[13px] font-semibold truncate">{a.fileName}</span>
        <span className="block text-[11px] font-normal text-slate-500">{formatFileSize(a.fileSize)}</span>
      </a>
      {/* The eye as everywhere; Download stays on the page, and a link that no longer works says so. */}
      <span className="flex items-center gap-0.5 shrink-0">
        <PreviewButton fileName={a.fileName} onClick={() => void filePreview.open(fileSource(a))} />
        <Tooltip title="Download">
          <button
            type="button"
            aria-label={`Download ${a.fileName}`}
            onClick={() => void filePreview.download(fileSource(a))}
            className={`${ICON_BTN_GHOST} !text-slate-500 hover:!text-slate-900`}
          >
            <DownloadOutlined aria-hidden />
          </button>
        </Tooltip>
      </span>
    </div>
  );

  // A quote's thread spans its revisions: each message says which Sales Reference it was written on.
  const writtenOn = (c: Comment) =>
    source.showQuoteNumber && c.quoteNumber ? <span className={`${REF} text-[11px] text-slate-500`}>{c.quoteNumber}</span> : null;

  const LINE_ACTION = "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-slate-300 bg-transparent border-none cursor-pointer p-0";

  // Within its 2 minutes the writer's Delete takes one click, as in any messenger; the rest can't be
  // taken back that easily, so they ask first. So does one whose files go with it: customs may have approved them.
  const lineActions = (c: Comment, isMe: boolean) => {
    const pullBack = isMe && now - Date.parse(c.createdAt) <= CHAT_PULL_BACK_MS;
    const filesGo = c.attachments.length > 0 && !!source.filesQuestion;
    const onDelete = filesGo ? () => void askRemove(c) : pullBack ? () => deleteComment.mutate(c.id) : undefined;
    const deleteIcon = (
      <button type="button" aria-label="Delete message" title="Delete" onClick={onDelete} className={`${LINE_ACTION} hover:text-red-600`}>
        <DeleteOutlined className="text-[11px]" />
      </button>
    );
    return (
      <>
        {isMe && !pullBack && !c.struckAt && (
          <Popconfirm title="Cross out this message?" description="It stays in the chat, struck through. This can't be undone." okText="Cross out" onConfirm={() => strikeComment.mutate(c.id)}>
            <button type="button" aria-label="Cross out message" title="Cross out" className={`${LINE_ACTION} hover:text-indigo-600`}>
              <StrikethroughOutlined className="text-[11px]" />
            </button>
          </Popconfirm>
        )}
        {pullBack || (filesGo && canDeleteAny)
          ? deleteIcon
          : canDeleteAny && (
              <Popconfirm title="Delete this message?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => deleteComment.mutate(c.id)}>
                {deleteIcon}
              </Popconfirm>
            )}
      </>
    );
  };

  const row = (c: Comment, isMe: boolean, firstOfGroup: boolean) => {
    const struck = !!c.struckAt;
    const text = c.message && (
      <div
        // anywhere: a long text with no spaces (a code, a link) wraps too, instead of running out of the panel.
        className={`max-w-full px-3.5 py-2 rounded-xl text-[13px] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere] ${
          struck ? "bg-slate-100 text-slate-500 line-through" : isMe ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-900"
        }`}
      >
        {withMentions(c.message, isMe && !struck)}
      </div>
    );
    const struckNote = struck && <span className="text-[11px] text-slate-500">Crossed out</span>;

    if (isMe) {
      return (
        <div className="group flex flex-col items-end gap-1">
          <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
            {lineActions(c, true)}
            {writtenOn(c)}
            {timeLabel(c.createdAt)}
            <ReadTicks read={c.readByOthers} />
          </span>
          <div className="max-w-[80%] min-w-0 flex flex-col items-end gap-1.5">
            {text}
            {struckNote}
            {c.attachments.map(fileCard)}
          </div>
        </div>
      );
    }

    return (
      <div className="group flex items-start gap-3">
        <span className="w-9 shrink-0">
          {firstOfGroup && (
            <span className={`flex items-center justify-center w-9 h-9 rounded-full text-[13px] font-bold ${toneFor(c.authorId)}`}>
              {initials(c.authorName)}
            </span>
          )}
        </span>
        <div className="max-w-[80%] min-w-0 flex flex-col items-start gap-1.5">
          {firstOfGroup && (
            <span className="flex items-baseline gap-2">
              <span className="text-[13px] font-bold text-slate-900">{c.authorName || "Unknown"}</span>
              <span className="text-[11px] text-slate-500">{timeLabel(c.createdAt)}</span>
              {writtenOn(c)}
            </span>
          )}
          {text}
          {struckNote}
          {c.attachments.map(fileCard)}
        </div>
        {canDeleteAny && <span className="self-end pb-2 shrink-0 text-[11px]">{lineActions(c, false)}</span>}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-white">
      {filePreview.modal}
      <ConfirmModal
        open={!!removing}
        danger
        title="Delete this message?"
        description={removing?.text ?? READING_SHIPMENT}
        confirmLabel="Delete"
        loading={!!removing && (removing.text === null || deleteComment.isPending)}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && deleteComment.mutate(removing.id, { onSettled: () => setRemoving(null) })}
      />
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 flex flex-col gap-1.5">
        {isLoading && <p className={`${HINT} text-center py-4`}>Loading…</p>}
        {!isLoading && comments.length === 0 && (
          <p className={`${HINT} text-center py-6`}>
            {isLoadingError ? <LoadFailed what="the messages" error={apiErrorMessage(error)} onRetry={() => void refetch()} /> : source.emptyText}
          </p>
        )}

        {comments.map((c, i) => {
          const prev = comments[i - 1];
          const isMe = c.authorId === user?.id;
          const newDay = !prev || dayKey(prev.createdAt) !== dayKey(c.createdAt);
          // A run is the same author on the same day, within a quarter of an hour.
          const firstOfGroup =
            newDay || prev!.authorId !== c.authorId || Date.parse(c.createdAt) - Date.parse(prev!.createdAt) > 15 * 60 * 1000;
          return (
            <div key={c.id} className="flex flex-col gap-1.5">
              {newDay && (
                <div className="flex items-center gap-3 my-2">
                  <span className="flex-1 h-px bg-slate-200" />
                  <Pill tone="slate">{dayLabel(c.createdAt)}</Pill>
                  <span className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              <div className={firstOfGroup ? "mt-3" : ""}>{row(c, isMe, firstOfGroup)}</div>
            </div>
          );
        })}
      </div>

      <div className="relative shrink-0 border-t border-slate-200 bg-white">
        {mentionOpen && (
          <ul role="listbox" aria-label="Mention a colleague" className="absolute bottom-full left-3 right-3 mb-1 p-1 m-0 list-none rounded-lg border border-slate-200 bg-white shadow-lg z-10">
            {mentionMatches.map((c, i) => (
              <li
                key={c.id}
                role="option"
                aria-selected={i === mentionIndex}
                // mousedown, not click, so the textarea keeps focus
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickMention(c);
                }}
                onMouseEnter={() => setMentionIndex(i)}
                className={`flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer text-[13px] text-slate-900 ${i === mentionIndex ? "bg-slate-100" : ""}`}
              >
                <span className={`flex items-center justify-center w-6 h-6 rounded-full text-[10px] font-bold ${toneFor(c.id)}`}>{initials(c.name)}</span>
                <span className="truncate">{c.name}</span>
              </li>
            ))}
          </ul>
        )}
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
            {files.map((f, i) => (
              <span key={`${f.name}-${i}`} className="flex items-center gap-1.5 max-w-full pl-2 pr-1 py-1 rounded-md bg-slate-100 text-[12px] text-slate-700">
                <span className="truncate">{f.name}</span>
                <span className="shrink-0 text-slate-500">{formatFileSize(f.size)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${f.name}`}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  className="shrink-0 flex items-center text-slate-400 hover:text-red-600 bg-transparent border-none cursor-pointer p-0.5"
                >
                  <CloseOutlined className="text-[10px]" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 p-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              // An empty file is refused here, by name: sent along it failed the whole message (SA30-1040).
              const picked = withoutEmptyFiles(Array.from(e.target.files ?? []));
              for (const f of picked.empty) toast.error(`${f.name} is empty and was not attached`);
              setFiles([...files, ...picked.files]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            aria-label="Attach files"
            onClick={() => fileInputRef.current?.click()}
            // As tall as the message field and the Send button beside it.
            className={`${ICON_BTN_GHOST} !w-8 !h-8`}
          >
            <PaperClipOutlined className="text-[18px]" />
          </button>
          <Input.TextArea
            value={message}
            ref={inputRef}
            placeholder="Write a message…  (@ to mention a colleague)"
            autoSize={{ minRows: 1, maxRows: 5 }}
            onChange={(e) => {
              setMessage(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
              setMentionDismissed(false);
              setMentionIndex(0);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={(e) => {
              if (mentionOpen) {
                const n = mentionMatches.length;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  pickMention(mentionMatches[Math.min(mentionIndex, n - 1)]!);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  // Closes the mention list only: handed up, the Drawer around the chat closed too and the
                  // message being written was lost (SHP-2018).
                  e.stopPropagation();
                  setMentionDismissed(true);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
          />
          <button
            type="button"
            aria-label="Send message"
            onClick={handleSend}
            disabled={!canSend}
            className={BTN_PRIMARY}
          >
            <SendOutlined />
          </button>
        </div>
      </div>
    </div>
  );
};

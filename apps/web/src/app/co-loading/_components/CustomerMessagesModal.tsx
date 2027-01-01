"use client";

import { useMemo, useRef, useState } from "react";
import { Button, Checkbox, Input, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { useSailingMessages, useSailingNotices, type SailingNoticeKind } from "@/hooks/useCoLoadingServices";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useNoticeWordings } from "@/hooks/useNoticeWordings";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import type { DraftText, NoticeLanguage } from "@/lib/customerDraft";
import { businessDateTime } from "@/lib/date";
import { MAILTO_LINK_TARGET, mailtoLink } from "@/lib/mailto";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { messageGroups, messageOf, messageRemarks, toldOf, type MessageGroup } from "../_lib/customerMessages";
import { notLoggedWords, recordedWords } from "../_lib/sailingLog";
import { LanguageSwitch } from "./ScheduleTable";

const TITLE: Record<SailingNoticeKind, string> = {
  booking_confirmed: "Booking confirmations",
  sailed: "Messages: sailed",
  rolled: "Messages: rolled to another sailing, or taken off",
  left_behind: "Messages: left behind",
  dates_changed: "Messages: dates changed",
};
// Some mail programs cut a longer link off without a word.
const LONG_LINK = 2000;

/** What is asked for: messages of a kind for these shipments of a sailing. */
export interface MessagesAsked {
  kind: SailingNoticeKind;
  shipmentIds: string[];
  /** When it was opened, so each opening reads anew. */
  at: number;
}

/**
 * The messages to the customers of the ticked shipments (Council Outlay 19, S3, S4): one per customer, in their language, with
 * the contact beside it, to copy or open in the user's own mail program. The app sends nothing; the customers written to are
 * then recorded as told together. A text copied or opened ticks its customer; only the ticked ones are recorded.
 */
export function CustomerMessagesModal({ sailingId, asked, onClose, onRecorded }: { sailingId: string; asked: MessagesAsked | null; onClose: () => void; onRecorded?: () => void }) {
  if (!asked) return null;
  return <Messages key={asked.at} sailingId={sailingId} asked={asked} onClose={onClose} onRecorded={onRecorded} />;
}

type Typed = Partial<DraftText>;

function Messages({ sailingId, asked, onClose, onRecorded }: { sailingId: string; asked: MessagesAsked; onClose: () => void; onRecorded?: () => void }) {
  const { kind } = asked;
  const { messages: read, isLoading, error, refetch } = useSailingMessages(sailingId, kind, asked.shipmentIds, asked.at);
  const { record } = useSailingNotices(sailingId);
  const { texts, ready } = useNoticeWordings();
  const { user } = useAuth();
  const message = useMessages();
  const sender = user?.displayName || user?.email || "";
  const groups = useMemo(() => messageGroups(read?.shipments ?? []), [read]);
  const [languages, setLanguages] = useState<Record<string, NoticeLanguage>>({});
  const [addresses, setAddresses] = useState<Record<string, string>>({});
  // What was typed, by customer and language: another language does not lose it.
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [written, setWritten] = useState<string[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const sending = useRef(false);

  const languageOf = (g: MessageGroup): NoticeLanguage => languages[g.key] ?? g.language ?? "en";
  const textOf = (g: MessageGroup): DraftText => {
    const language = languageOf(g);
    return { ...messageOf(kind, g, read?.sailings ?? [], language, sender, texts[`${kind}:${language}`]), ...typed[`${g.key}:${language}`] };
  };
  const type = (g: MessageGroup, part: Typed) => setTyped((now) => ({ ...now, [`${g.key}:${languageOf(g)}`]: { ...now[`${g.key}:${languageOf(g)}`], ...part } }));
  const mark = (g: MessageGroup, on = true) => setWritten((now) => (on ? [...now.filter((k) => k !== g.key), g.key] : now.filter((k) => k !== g.key)));
  const copy = async (g: MessageGroup) => {
    try {
      await navigator.clipboard.writeText(textOf(g).message);
      mark(g);
      message.success(`Message for ${g.name || "the customer"} copied`);
    } catch {
      message.error("Could not copy the message");
    }
  };

  const told = groups.filter((g) => written.includes(g.key));
  const save = async () => {
    if (sending.current || told.length === 0 || !read) return;
    sending.current = true;
    setSaid(null);
    const shipments = told.flatMap((g) => g.shipments);
    try {
      const answer = await record.mutateAsync({
        kind,
        shipmentIds: shipments.map((s) => s.shipmentId),
        channel: "email",
        seen: shipments.map((s) => ({ shipmentId: s.shipmentId, ...s.seen })),
        told: told.flatMap((g) => toldOf(kind, g, read.sailings, textOf(g).message)),
      });
      const { done, already } = recordedWords(shipments.length, answer.recorded ?? shipments.length);
      if (done) message.success(done);
      if (already) message.warning(already);
      const notLogged = notLoggedWords(answer.notLogged);
      if (notLogged) message.warning(notLogged);
      onRecorded?.();
      onClose();
    } catch (err) {
      setSaid(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };
  const ask = useAskToDiscard({ saving: record.isPending, unsaved: written.length > 0 || Object.keys(typed).length > 0, onClose });
  const remarks = read ? messageRemarks(kind, read.shipments, read.sailings) : [];

  return (
    <AppModal
      open
      onClose={ask.close}
      maskClosable={false}
      size="large"
      title={TITLE[kind]}
      subtitle="One message per customer, to copy or open in your mail program. The app sends nothing."
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {said ? (
            <span className="text-[13px] text-red-600" role="alert">
              {said}
            </span>
          ) : ask.leaving ? (
            <span className="text-[13px] text-amber-700" role="alert">
              {written.length > 0 ? "Nobody is recorded as told yet." : "What you typed is not kept."} Close again to leave.
            </span>
          ) : (
            read && <span className={HINT}>{told.length === 0 ? "Copy or open a message: its customer is then ticked as written to." : `${told.length} of ${groups.length} written to`}</span>
          )}
          <Button onClick={ask.close}>{ask.leaving ? "Leave" : "Close"}</Button>
          <Button type="primary" disabled={told.length === 0} loading={record.isPending} onClick={() => void save()}>
            {told.length <= 1 ? "Record as told" : `Record ${told.length} as told`}
          </Button>
        </div>
      }
    >
      {isLoading || (read && !ready && groups.length === 0) ? (
        <div className="flex items-center gap-2 py-4" role="status">
          <Spin size="small" />
          <span className={HINT}>Preparing the messages…</span>
        </div>
      ) : !read ? (
        <LoadFailed what="the messages" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          {!read.companiesRead && (
            <p className="m-0 text-[13px] text-amber-700" role="alert">
              The Customer Database could not be read: the languages and the contacts are not known. Pick the language and type the address yourself.
            </p>
          )}
          {remarks.map((words) => (
            <p key={words} className="m-0 text-[13px] text-amber-700" role="status">
              {words}
            </p>
          ))}
          {groups.map((g) => {
            const text = textOf(g);
            const to = addresses[g.key] ?? g.to;
            const href = mailtoLink({ to, ...text });
            const before = g.shipments.filter((s) => s.seen.toldAt);
            const who = g.name || "the customer";
            return (
              <section key={g.key} aria-label={`Message for ${who}`} className="rounded-xl border border-slate-200 p-4">
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <Checkbox aria-label={`${who} was written to`} checked={written.includes(g.key)} onChange={(e) => mark(g, e.target.checked)} />
                  <h3 className="m-0 min-w-0 text-[14px] font-semibold text-slate-900 [overflow-wrap:anywhere]">{g.name || "No customer on the shipment"}</h3>
                  <span className={HINT}>{g.shipments.length === 1 ? g.shipments[0]!.jobNumber : `${g.shipments.length} shipments`}</span>
                  {written.includes(g.key) && <Pill tone="green">written to</Pill>}
                  <span className="ml-auto max-sm:ml-0">
                    <LanguageSwitch label={`Language of the message for ${who}`} value={languageOf(g)} onChange={(language) => setLanguages((now) => ({ ...now, [g.key]: language }))} />
                  </span>
                </div>
                {g.agent && <p className={`${HINT} m-0 mb-2`}>The consignee: the customer on the shipment, {g.agent}, is an overseas agent.</p>}
                {before.length > 0 && (
                  <p className="m-0 mb-2 text-[13px] text-amber-700" role="status">
                    Told already: {before.map((s) => `${s.jobNumber} (${businessDateTime(s.seen.toldAt)})`).join(", ")}.
                  </p>
                )}
                <div className="flex flex-col gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className={LABEL_TEXT}>To{g.contact ? ` · ${g.contact}` : ""}</span>
                    <Input aria-label={`Address of ${who}`} value={to} placeholder="No e-mail address is known: type it, or copy the text" onChange={(e) => setAddresses((now) => ({ ...now, [g.key]: e.target.value }))} />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className={LABEL_TEXT}>Subject</span>
                    <Input aria-label={`Subject for ${who}`} value={text.subject} onChange={(e) => type(g, { subject: e.target.value })} />
                  </label>
                  <Input.TextArea aria-label={`Message text for ${who}`} autoSize={{ minRows: 6, maxRows: 18 }} value={text.message} onChange={(e) => type(g, { message: e.target.value })} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button onClick={() => void copy(g)}>Copy text</Button>
                    <Button type="primary" ghost href={href} {...MAILTO_LINK_TARGET} onClick={() => mark(g)}>
                      Open in mail
                    </Button>
                    {href.length > LONG_LINK && <span className={HINT}>A long message: if your mail program cuts it off, use Copy text.</span>}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </AppModal>
  );
}

"use client";

import { useRef, useState } from "react";
import { Alert, Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { NoticeSource, canReadNotice } from "@/components/NoticeSource";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { masterJobNoticeAsNow, readMasterJobNotice, useKeepMasterJobNotice, type MasterJobNotice } from "@/hooks/useMasterJobTelling";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";
import { fileToBase64 } from "@/lib/files";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT } from "@/styles/ui";
import { readItemWords, ticksLeft } from "../_lib/readNotice";

interface MasterJobReadNoticeModalProps {
  masterJob: MasterJobItem;
  onClose: () => void;
  /** Kept; `datesMoved`: its vessel or dates changed, so there may be customers to tell. */
  onKept: (datesMoved: boolean) => void;
}

/** A carrier's notice read once for the whole master job (Council Outlay 17, B4): what a person ticks goes where it belongs. */
export function MasterJobReadNoticeModal({ masterJob, onClose, onKept }: MasterJobReadNoticeModalProps) {
  const message = useMessages();
  const keepNotice = useKeepMasterJobNotice(masterJob.id);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<MasterJobNotice | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const show = (notice: MasterJobNotice, ticks: Set<string>) => {
    setRead(notice);
    setTicked(ticks);
  };

  // At once, before the buttons are drawn greyed: the second click of a double-click read or kept it twice.
  const sending = useRef(false);
  const startReading = async () => {
    if (sending.current) return;
    sending.current = true;
    setError(null);
    setReading(true);
    try {
      const notice = await readMasterJobNotice(masterJob.id, file ? { fileBase64: await fileToBase64(file), fileName: file.name } : { text: text.trim() });
      show(notice, new Set(notice.items.flatMap((i) => (i.ticked ? [i.key] : []))));
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      sending.current = false;
      setReading(false);
    }
  };

  const keep = async () => {
    if (!read || sending.current) return;
    sending.current = true;
    setError(null);
    try {
      const { kept, datesMoved } = await keepNotice.mutateAsync({
        extracted: read.extracted,
        keys: read.items.filter((i) => ticked.has(i.key)).map((i) => i.key),
        file: file ? { fileName: file.name, fileType: file.type, contentBase64: await fileToBase64(file) } : undefined,
      });
      message.success(kept === 0 ? `${file?.name ?? "The file"} is in Documents` : `${kept === 1 ? "1 fact" : `${kept} facts`} kept`);
      onKept(datesMoved);
    } catch (err) {
      setError(apiErrorMessage(err));
      // Refused, or stopped part of the way: what is still left of the notice, beside the master job as it is now.
      await masterJobNoticeAsNow(masterJob.id, read).then((now) => show(now, ticksLeft(ticked, now.items)), () => {});
    } finally {
      sending.current = false;
    }
  };

  const toggle = (key: string, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const busy = reading || keepNotice.isPending;
  const footer = read ? (
    <div className="flex justify-between gap-2">
      <Button disabled={busy} onClick={() => setRead(null)}>Read another</Button>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="primary" loading={keepNotice.isPending} disabled={ticked.size === 0 && !file} onClick={keep}>
          {ticked.size === 0 && file ? "Keep the file only" : `Keep ${ticked.size === 1 ? "1 fact" : `${ticked.size} facts`}`}
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex justify-end gap-2">
      <Button onClick={onClose}>Cancel</Button>
      <Button type="primary" loading={reading} disabled={!canReadNotice(text, file)} onClick={startReading}>
        Read
      </Button>
    </div>
  );

  return (
    <AppModal open onClose={onClose} closable={!keepNotice.isPending} title="Read a notice" subtitle={masterJob.mczNumber} footer={footer}>
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        {read?.warnings.map((words) => <Alert key={words} type="warning" showIcon message={words} />)}
        {!read ? (
          <NoticeSource text={text} file={file} onText={setText} onFile={setFile} onError={setError} />
        ) : (
          <>
            {read.otherMasterJob && (
              <Alert type="warning" showIcon message={`This notice names ${read.containersFound.join(", ")}, and none of these is on ${masterJob.mczNumber}. Is it the right one? Nothing is ticked.`} />
            )}
            {read.items.length === 0 ? (
              <p className={EMPTY_STATE}>Nothing new found in this notice: no dates, or the master job has them already.</p>
            ) : (
              <ul className="m-0 list-none divide-y divide-slate-100 p-0">
                {read.items.map((item) => (
                  <ReadRow key={item.key} item={item} ticked={ticked.has(item.key)} onToggle={(on) => toggle(item.key, on)} />
                ))}
              </ul>
            )}
            {file && <p className={`${HINT} m-0`}>{file.name} goes into the master job&apos;s Documents once, as a Carrier notice.</p>}
          </>
        )}
      </div>
    </AppModal>
  );
}

function ReadRow({ item, ticked, onToggle }: { item: interfaces.MasterJobReadItem; ticked: boolean; onToggle: (on: boolean) => void }) {
  return (
    <li className="py-2">
      <Checkbox checked={ticked} disabled={!!item.refusal} onChange={(e) => onToggle(e.target.checked)}>
        <span className="font-medium text-slate-900">{item.label}</span>
        {item.day && <span className="ml-2 tabular-nums text-slate-700">{formatDate(item.day)}</span>}
      </Checkbox>
      {readItemWords(item).map((words) => (
        <div key={words} className={`${HINT} ml-6 break-words`}>{words}</div>
      ))}
      {item.refusal && <div className={`${HINT} ml-6 !text-amber-700`}>{item.refusal}</div>}
    </li>
  );
}

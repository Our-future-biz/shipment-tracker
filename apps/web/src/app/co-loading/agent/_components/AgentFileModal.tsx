"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Input, Select } from "antd";
import { DeleteOutlined, UploadOutlined } from "@ant-design/icons";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useAgentFileActions, type AgentFileKind } from "@/hooks/useAgentFiles";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { fileToBase64, formatFileSize } from "@/lib/files";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { FILE_ACCEPT, FILE_KINDS, FILE_NOTE_MAX, FILE_WORDS, fileProblem } from "../../_lib/agentFiles";
import { Field } from "./CargoFields";
import { FormFooter } from "./FormFooter";

/** What a file can be sent for: a shipment, or the box of a sailing. */
export interface FilePlace {
  id: string;
  label: string;
  box?: boolean;
}

interface AgentFileModalProps {
  open: boolean;
  onClose: () => void;
  places: readonly FilePlace[];
}

const EMPTY = { of: undefined as string | undefined, kind: undefined as AgentFileKind | undefined, note: "" };

// The agent sends papers and photos: all of one pick are of one kind and for one place. They go one by one; those not sent stay in the form.
export function AgentFileModal({ open, onClose, places }: AgentFileModalProps) {
  const { send, refresh } = useAgentFileActions();
  const message = useMessages();
  const size = useNarrowWindow() ? "large" : "small";
  const input = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState(EMPTY);
  const [files, setFiles] = useState<File[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [sending, setSending] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    setForm({ ...EMPTY, of: places.length === 1 ? places[0]!.id : undefined });
    setFiles([]);
    setProblems([]);
    // Only opening it starts it afresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const place = places.find((p) => p.id === form.of);
  const busy = sending !== null;
  const ask = useAskToDiscard({ saving: busy, unsaved: files.length > 0 || !!form.note.trim(), onClose });
  const edit = (more: Partial<typeof EMPTY>) => {
    setForm((now) => ({ ...now, ...more }));
    setProblems([]);
    ask.stay();
  };
  const pick = (picked: File[]) => {
    const wrong = picked.flatMap((f) => (fileProblem(f) ? [`${f.name}: ${fileProblem(f)}`] : []));
    const right = picked.filter((f) => !fileProblem(f));
    setFiles((now) => [...now, ...right.filter((f) => !now.some((n) => n.name === f.name && n.size === f.size && n.lastModified === f.lastModified))]);
    setProblems(wrong);
    ask.stay();
  };
  const go = async () => {
    if (!place) return setProblems(["Pick what the files are for."]);
    if (!form.kind) return setProblems(["Pick what the files are."]);
    if (files.length === 0) return setProblems(["Choose the files."]);
    setProblems([]);
    const failed: { file: File; why: string }[] = [];
    let done = 0;
    for (const [i, file] of files.entries()) {
      setSending(i + 1);
      try {
        await send.mutateAsync({ ...(place.box ? { sailingId: place.id } : { shipmentId: place.id }), kind: form.kind, note: form.note.trim(), fileName: file.name, contentBase64: await fileToBase64(file) });
        done++;
      } catch (err) {
        failed.push({ file, why: apiErrorMessage(err) });
      }
    }
    setSending(null);
    void refresh();
    if (done > 0) message.success(done === 1 ? "File sent: we check it" : `${done} files sent: we check them`);
    if (failed.length === 0) return onClose();
    setFiles(failed.map((f) => f.file));
    setProblems(failed.map((f) => `${f.file.name}: ${f.why}`));
  };
  const ships = places.filter((p) => !p.box);
  const boxes = places.filter((p) => p.box);
  const group = (label: string, of: readonly FilePlace[]) => (of.length > 0 ? [{ label, options: of.map((p) => ({ value: p.id, label: p.label })) }] : []);

  return (
    <AppModal
      open={open}
      onClose={ask.close}
      closable={!busy}
      title="Send files"
      footer={
        <FormFooter
          ask={ask}
          busy={busy}
          extra={
            busy &&
            files.length > 1 && (
              <span className={HINT} role="status">
                Sending {sending} of {files.length}…
              </span>
            )
          }
        >
          <Button type="primary" loading={busy} onClick={() => void go()}>
            Send
          </Button>
        </FormFooter>
      }
    >
      <div className="flex flex-col gap-3">
        <Field id="agent-file-of" label="For">
          <Select
            id="agent-file-of"
            showSearch
            optionFilterProp="label"
            placeholder={boxes.length > 0 ? "A shipment or the box" : "A shipment"}
            value={form.of}
            disabled={busy}
            onChange={(of) => edit({ of, ...(places.find((p) => p.id === of)?.box === place?.box ? {} : { kind: undefined }) })}
            options={[...group("The box", boxes), ...group("Your shipments", ships)]}
          />
        </Field>
        <Field id="agent-file-kind" label="What it is">
          <Select id="agent-file-kind" placeholder={place ? "Pick what the files are" : "First pick what they are for"} value={form.kind} disabled={busy || !place} onChange={(kind) => edit({ kind })} options={place ? FILE_KINDS[place.box ? "box" : "shipment"] : []} />
        </Field>
        <div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept={FILE_ACCEPT}
            aria-label="Files to send"
            onChange={(e) => {
              pick(Array.from(e.target.files ?? []));
              // The same file can be chosen again after it was taken off.
              e.target.value = "";
            }}
          />
          <Button icon={<UploadOutlined />} disabled={busy} onClick={() => input.current?.click()}>
            Choose files
          </Button>
          <p className={`${HINT} m-0 mt-1`}>{FILE_WORDS}</p>
          {files.length > 0 && (
            <ul className="m-0 mt-2 max-h-[220px] list-none overflow-auto rounded-lg border border-slate-200 p-0 text-[13px] text-slate-700">
              {files.map((f, i) => (
                <li key={`${f.name}-${f.lastModified}-${i}`} className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5 last:border-b-0">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{f.name}</span>
                  <span className="whitespace-nowrap text-[12px] text-slate-500">{formatFileSize(f.size)}</span>
                  <Button type="text" size={size} icon={<DeleteOutlined />} aria-label={`Take off ${f.name}`} disabled={busy} onClick={() => setFiles((now) => now.filter((_, n) => n !== i))} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <Field id="agent-file-note" label="Note (optional)">
          <Input id="agent-file-note" maxLength={FILE_NOTE_MAX} value={form.note} disabled={busy} onChange={(e) => edit({ note: e.target.value })} />
        </Field>
        {problems.length > 0 && (
          <div className="text-[13px] text-red-600" role="alert">
            {problems.map((p) => (
              <p key={p} className="m-0 [overflow-wrap:anywhere]">
                {p}
              </p>
            ))}
          </div>
        )}
      </div>
    </AppModal>
  );
}

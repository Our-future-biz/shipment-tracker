"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Input, Radio, Select } from "antd";
import { AppModal } from "@/components/AppModal";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDecideAgentFile, useServiceAgentFiles, useShowToAgent, type AgentFileToCheck, type ServiceShownFile } from "@/hooks/useAgentFiles";
import { useFilePreview } from "@/hooks/useFilePreview";
import { apiErrorMessage } from "@/lib/api";
import { useCanManageDocuments } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday, formatDayWords } from "@/lib/date";
import { DOCUMENT_TYPES, documentTypeLabel } from "@/lib/documentTypes";
import { notAddedMessage } from "@/lib/files";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF } from "@/styles/ui";
import { filePlace, isPhoto } from "../_lib/agentFiles";
import { waitsWords } from "../_lib/agentQueue";
import { PaperLink } from "./PaperLink";
import { RefreshFailed } from "./ReadFailed";

const ROW = "flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700";
const SUBHEAD = "m-0 flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold text-slate-700";

const documentsHref = (f: { shipmentId: string | null; masterJobId: string | null }) => (f.shipmentId ? `/shipments/${f.shipmentId}?tab=documents` : `/master-jobs?open=${f.masterJobId}&tab=documents`);

interface AgentPapersCardProps {
  serviceId: string;
  /** Only what concerns this sailing. */
  sailingId?: string;
}

// The files the handling agent sent and wait for our check, and what it sees of our documents.
export function AgentPapersCard({ serviceId, sailingId }: AgentPapersCardProps) {
  const { waiting, shown, isError, error, refreshFailed, refetch, previewSource } = useServiceAgentFiles(serviceId);
  const { accept, acceptOne, refuse, refresh } = useDecideAgentFile();
  const show = useShowToAgent();
  const canManageDocuments = useCanManageDocuments();
  const preview = useFilePreview();
  const message = useMessages();
  const [asked, setAsked] = useState<{ file: AgentFileToCheck; yes: boolean } | null>(null);
  const [type, setType] = useState("");
  const [how, setHow] = useState<"add" | "replace" | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [many, setMany] = useState(false);
  useEffect(() => {
    setType(asked?.file.documentType ?? "");
    setHow(null);
    setReason("");
    setProblem(null);
  }, [asked]);

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The agent&apos;s files could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  const here = sailingId ? waiting.filter((f) => f.sailing?.id === sailingId) : waiting;
  const seen = sailingId ? shown.filter((f) => f.sailing?.id === sailingId) : shown;
  if (here.length === 0 && seen.length === 0 && !asked) return refreshFailed ? <RefreshFailed boxed what="agent's files" onRetry={refetch} /> : null;
  const today = businessToday();
  const busy = accept.isPending || refuse.isPending;
  const noMasterJob = (f: AgentFileToCheck) => !f.shipmentId && !f.masterJob;
  const photos = here.filter((f) => isPhoto(f.kind) && !noMasterJob(f));

  const acceptPhotos = async (of: readonly AgentFileToCheck[]) => {
    setMany(true);
    const failed: { name: string; reason: string }[] = [];
    for (const file of of) await acceptOne({ file }).catch((err: unknown) => failed.push({ name: file.fileName, reason: apiErrorMessage(err) }));
    await refresh(of);
    setMany(false);
    if (failed.length > 0) message.error(notAddedMessage(failed));
    else message.success(of.length === 1 ? "Photo accepted" : `${of.length} photos accepted`);
  };
  const send = async () => {
    if (!asked) return;
    const { file, yes } = asked;
    if (!yes && !reason.trim()) return setProblem("Say why it is refused: the agent sees it.");
    if (yes && file.earlier && !how) return setProblem("Say whether it replaces the earlier file or is kept beside it.");
    try {
      if (yes) await accept.mutateAsync({ file, documentType: type, ...(how ? { how } : {}) });
      else await refuse.mutateAsync({ file, reason: reason.trim() });
      message.success(yes ? "File accepted: it is among the documents" : "File refused");
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  const hide = (f: ServiceShownFile) => show.mutate({ of: f.shipmentId ? { shipmentId: f.shipmentId } : { masterJobId: f.masterJobId! }, documentId: f.documentId, on: false });

  return (
    <SectionCard title="Files with the agent" bodyClassName="p-0" extra={here.length > 0 && <CountChip count={here.length} />}>
      {refreshFailed && <RefreshFailed what="agent's files" onRetry={refetch} />}
      {here.length > 0 && (
        <h3 className={SUBHEAD}>
          Waiting for our check
          {photos.length > 1 && (
            <Button size="small" loading={many} onClick={() => void acceptPhotos(photos)}>
              Accept all {photos.length} photos
            </Button>
          )}
        </h3>
      )}
      <ul className="m-0 max-h-[560px] list-none overflow-auto p-0">
        {here.map((f) => {
          const waits = waitsWords(businessDayOf(f.sentAt), today);
          return (
            <li key={f.id} className={ROW}>
              <span className="min-w-0 flex-1 basis-[260px] [overflow-wrap:anywhere]">
                {f.shipmentId ? (
                  <Link href={`/shipments/${f.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
                    {filePlace(f)}
                  </Link>
                ) : (
                  <span className="font-semibold text-slate-900">
                    {filePlace(f, !sailingId)}
                  </span>
                )}{" "}
                · {f.kindLabel}
                <PaperLink file={f} source={previewSource(f)} preview={preview} />
                {f.note && <span className="block">{f.note}</span>}
                <span className="block text-[12px] text-slate-500">
                  {f.askedByName || "The agent"} · waits <span className={waits.late ? "font-semibold text-red-600" : ""}>{waits.text}</span>
                </span>
                {noMasterJob(f) && <span className="block text-[12px] text-amber-700">The sailing has no Master Job yet: make or link one, then the file can be accepted there.</span>}
              </span>
              <span className="flex gap-2">
                <Button size="small" type="primary" disabled={noMasterJob(f) || many} aria-label={`Accept ${f.fileName}`} onClick={() => (isPhoto(f.kind) ? void acceptPhotos([f]) : setAsked({ file: f, yes: true }))}>
                  Accept
                </Button>
                <Button size="small" disabled={many} aria-label={`Refuse ${f.fileName}`} onClick={() => setAsked({ file: f, yes: false })}>
                  Refuse
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      {seen.length > 0 && (
        <>
          <h3 className={SUBHEAD}>What the agent sees of our documents</h3>
          <ul className="m-0 max-h-[400px] list-none overflow-auto p-0">
            {seen.map((f) => (
              <li key={f.id} className={ROW}>
                <span className="min-w-0 flex-1 basis-[260px] [overflow-wrap:anywhere]">
                  <Link href={documentsHref(f)} className={`${LINK} ${REF} font-semibold`}>
                    {f.jobNumber || "(no number yet)"}
                  </Link>{" "}
                  · {f.documentType}
                  <PaperLink file={f} source={previewSource(f)} preview={preview} />
                  <span className="block text-[12px] text-slate-500">
                    {f.sharedByName && `${f.sharedByName}, `}since {formatDayWords(businessDayOf(f.since))}
                  </span>
                </span>
                <Button size="small" loading={show.isPending && show.variables?.documentId === f.documentId} aria-label={`Hide ${f.fileName} from the agent`} onClick={() => hide(f)}>
                  Hide
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={`${HINT} m-0 px-4 py-3`}>The agent sees none of our documents until one is switched on: in the Documents of a shipment or Master Job, open the row&apos;s menu and pick Show to the agent.</p>
      {preview.modal}
      <AppModal
        open={asked !== null}
        onClose={busy ? () => undefined : () => setAsked(null)}
        title={asked?.yes ? "Accept this file?" : "Refuse this file?"}
        subtitle={asked ? `${filePlace(asked.file, !sailingId)} · ${asked.file.fileName}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" danger={!asked?.yes} loading={busy} onClick={() => void send()}>
              {asked?.yes ? "Accept" : "Refuse"}
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
            {asked.yes ? (
              <>
                <p className="m-0">It becomes a document of {asked.file.shipmentId ? filePlace(asked.file) : `Master Job ${asked.file.masterJob?.mczNumber ?? ""}`}.</p>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Document type</span>
                  <Select aria-label="Document type" value={type} onChange={setType} options={DOCUMENT_TYPES.map((t) => ({ value: t, label: documentTypeLabel(t) }))} />
                </label>
                {asked.file.earlier && (
                  <>
                    <p className="m-0 [overflow-wrap:anywhere]">{asked.file.earlier} was accepted before.</p>
                    <Radio.Group
                      aria-label="What happens to the earlier file"
                      className="!flex flex-col gap-1.5"
                      value={how}
                      onChange={(e) => {
                        setHow(e.target.value as "add" | "replace");
                        setProblem(null);
                      }}
                    >
                      <Radio value="replace" disabled={asked.file.earlierApproved && !canManageDocuments}>
                        This one replaces it: the earlier stays, marked REPLACED, and counts no more
                      </Radio>
                      <Radio value="add">Keep both</Radio>
                    </Radio.Group>
                    {asked.file.earlierApproved && <p className={`${HINT} m-0`}>Customs approved the earlier one{canManageDocuments ? ": the new one waits for their review again." : ": only a manager replaces it."}</p>}
                  </>
                )}
              </>
            ) : (
              <>
                <p className={`${HINT} m-0`}>The agent sees the reason.</p>
                <Input
                  aria-label="Why it is refused"
                  maxLength={300}
                  placeholder="Why it is refused"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setProblem(null);
                  }}
                />
              </>
            )}
            {problem && (
              <p className="m-0 text-red-600" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </AppModal>
    </SectionCard>
  );
}

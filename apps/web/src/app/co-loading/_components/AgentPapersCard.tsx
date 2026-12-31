"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Radio, Select } from "antd";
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
import { RefuseModal, type ToRefuse } from "./RefuseModal";
import { REQUEST_LIST, RequestTick, RequestTools, useRequestList } from "./RequestTools";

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
  const { accept, acceptOne, refuseOne, refresh } = useDecideAgentFile();
  const show = useShowToAgent();
  const canManageDocuments = useCanManageDocuments();
  const preview = useFilePreview();
  const message = useMessages();
  const [asked, setAsked] = useState<AgentFileToCheck | null>(null);
  const [refusing, setRefusing] = useState<(ToRefuse & { file: AgentFileToCheck })[] | null>(null);
  const [type, setType] = useState("");
  const [how, setHow] = useState<"add" | "replace" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [many, setMany] = useState(false);
  useEffect(() => {
    setType(asked?.documentType ?? "");
    setHow(null);
    setProblem(null);
  }, [asked]);
  const here = sailingId ? waiting.filter((f) => f.sailing?.id === sailingId) : waiting;
  const list = useRequestList(here, (f) => [filePlace(f, true), f.kindLabel, f.fileName, f.note, f.sailing?.name, f.askedByName]);

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The agent&apos;s files could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  const seen = sailingId ? shown.filter((f) => f.sailing?.id === sailingId) : shown;
  if (here.length === 0 && seen.length === 0 && !asked && !refusing) return refreshFailed ? <RefreshFailed boxed what="agent's files" onRetry={refetch} /> : null;
  const today = businessToday();
  const busy = accept.isPending;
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
    if (asked.earlier && !how) return setProblem("Say whether it replaces the earlier file or is kept beside it.");
    try {
      await accept.mutateAsync({ file: asked, documentType: type, ...(how ? { how } : {}) });
      message.success("The file is accepted: it is among the documents");
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };
  const toRefuse = (f: AgentFileToCheck) => ({ id: f.id, words: [filePlace(f, !sailingId), f.kindLabel, f.fileName].join(" · "), waits: waitsWords(businessDayOf(f.sentAt), today).text, file: f, refuse: (reason: string) => refuseOne({ file: f, reason }) });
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
      <RequestTools list={list} what="files">
        <Button disabled={list.ticked.length === 0 || many} onClick={() => setRefusing(list.ticked.map(toRefuse))}>
          Refuse {list.ticked.length > 0 && list.ticked.length}
        </Button>
      </RequestTools>
      <ul className={REQUEST_LIST}>
        {list.shown.map((f) => {
          const waits = waitsWords(businessDayOf(f.sentAt), today);
          return (
            <li key={f.id} className={ROW}>
              <RequestTick list={list} row={f} label={`Tick ${f.fileName}`} />
              <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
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
                <Button size="small" type="primary" disabled={noMasterJob(f) || many} aria-label={`Accept ${f.fileName}`} onClick={() => (isPhoto(f.kind) ? void acceptPhotos([f]) : setAsked(f))}>
                  Accept
                </Button>
                <Button size="small" disabled={many} aria-label={`Refuse ${f.fileName}`} onClick={() => setRefusing([toRefuse(f)])}>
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
        title="Accept this file?"
        subtitle={asked ? `${filePlace(asked, !sailingId)} · ${asked.fileName}` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" loading={busy} onClick={() => void send()}>
              Accept
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
                <p className="m-0">It becomes a document of {asked.shipmentId ? filePlace(asked) : `Master Job ${asked.masterJob?.mczNumber ?? ""}`}.</p>
                <label className="flex flex-col gap-1">
                  <span className="font-medium">Document type</span>
                  <Select aria-label="Document type" value={type} onChange={setType} options={DOCUMENT_TYPES.map((t) => ({ value: t, label: documentTypeLabel(t) }))} />
                </label>
                {asked.earlier && (
                  <>
                    <p className="m-0 [overflow-wrap:anywhere]">{asked.earlier} was accepted before.</p>
                    <Radio.Group
                      aria-label="What happens to the earlier file"
                      className="!flex flex-col gap-1.5"
                      value={how}
                      onChange={(e) => {
                        setHow(e.target.value as "add" | "replace");
                        setProblem(null);
                      }}
                    >
                      <Radio value="replace" disabled={asked.earlierApproved && !canManageDocuments}>
                        This one replaces it: the earlier stays, marked REPLACED, and counts no more
                      </Radio>
                      <Radio value="add">Keep both</Radio>
                    </Radio.Group>
                    {asked.earlierApproved && <p className={`${HINT} m-0`}>Customs approved the earlier one{canManageDocuments ? ": the new one waits for their review again." : ": only a manager replaces it."}</p>}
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
      <RefuseModal items={refusing} of="file" what={["file", "files"]} refresh={() => refresh((refusing ?? []).map((r) => r.file))} onClose={() => setRefusing(null)} />
    </SectionCard>
  );
}

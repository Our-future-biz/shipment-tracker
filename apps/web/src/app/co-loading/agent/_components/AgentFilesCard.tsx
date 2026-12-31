"use client";

import { useState } from "react";
import { Button } from "antd";
import { UploadOutlined } from "@ant-design/icons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useAgentFileActions, useAgentFiles, type AgentFile, type AgentShownFile } from "@/hooks/useAgentFiles";
import { useFilePreview } from "@/hooks/useFilePreview";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { apiErrorMessage } from "@/lib/api";
import { businessDayOf, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { EMPTY_STATE, HINT, REF } from "@/styles/ui";
import { FILE_STATUS, filePlace } from "../../_lib/agentFiles";
import { PaperLink } from "../../_components/PaperLink";
import { RefreshFailed } from "../../_components/ReadFailed";
import { AgentFileModal, type FilePlace } from "./AgentFileModal";

const ROW = "flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700";
const SUBHEAD = "m-0 border-b border-slate-100 bg-slate-50 px-4 py-2 text-[12px] font-semibold text-slate-700";

interface AgentFilesCardProps {
  agent?: string;
  /** What the agent may send a file for from this page; none: nothing is sent from here. */
  places: readonly FilePlace[];
  /** Which files belong on this page. */
  belongs: (file: AgentFile | AgentShownFile) => boolean;
  /** The page is of several sailings: a box is named, and its files are sent from its own page (said below the list). */
  severalBoxes?: boolean;
}

// The papers between us and the agent: what we show it, and what it sent, with our answers (Council Outlay 18, step 10).
export function AgentFilesCard({ agent, places, belongs, severalBoxes = false }: AgentFilesCardProps) {
  const { files, isLoading, isError, refreshFailed, refetch, previewSource } = useAgentFiles(agent);
  const { withdraw } = useAgentFileActions();
  const preview = useFilePreview();
  const message = useMessages();
  const size = useNarrowWindow() ? "large" : "small";
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState<AgentFile | null>(null);
  const isAgent = !agent;
  if (isLoading) return null;
  if (isError || !files) return <RefreshFailed boxed what="files" onRetry={refetch} />;
  const sent = files.sent.filter(belongs);
  const shown = files.shown.filter(belongs);
  const sends = isAgent && places.length > 0;
  if (sent.length + shown.length === 0 && !sends) return null;
  const confirm = async () => {
    if (!leaving) return;
    try {
      await withdraw.mutateAsync({ id: leaving.id, expected: leaving.updatedAt });
      message.success("File withdrawn");
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setLeaving(null);
  };
  return (
    <>
      <SectionCard title="Files" bodyClassName="p-0" extra={sent.length + shown.length > 0 && <CountChip count={sent.length + shown.length} />}>
        {refreshFailed && <RefreshFailed what="files" onRetry={refetch} />}
        {sends && (
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-2.5">
            <Button size={size} icon={<UploadOutlined />} onClick={() => setOpen(true)}>
              Send files
            </Button>
            <span className={HINT}>Papers and photos of your shipments{places.some((p) => p.box) && " or the box"}. We check each one.</span>
          </div>
        )}
        {shown.length > 0 && (
          <>
            <h3 className={SUBHEAD}>{isAgent ? "From us" : "What the agent sees of our documents"}</h3>
            <ul className="m-0 list-none p-0">
              {shown.map((f) => (
                <li key={f.id} className={ROW}>
                  <span className="min-w-0 flex-1 basis-[240px]">
                    <span className={`${REF} font-semibold text-slate-900`}>{filePlace(f, severalBoxes)}</span> · {f.documentType}
                    <PaperLink file={f} source={previewSource(f)} preview={preview} />
                  </span>
                  <span className="text-[11px] text-slate-500">since {formatDayWords(businessDayOf(f.since))}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        {sent.length > 0 && (
          <>
            <h3 className={SUBHEAD}>{isAgent ? "Sent by you" : "Sent by the agent"}</h3>
            <ul className="m-0 max-h-[560px] list-none overflow-auto p-0">
              {sent.map((f) => (
                <li key={f.id} className={ROW}>
                  <span className="min-w-0 flex-1 basis-[240px] [overflow-wrap:anywhere]">
                    <span className={`${REF} font-semibold text-slate-900`}>{filePlace(f, severalBoxes)}</span> · {f.kindLabel}
                    <PaperLink file={f} source={previewSource(f)} preview={preview} />
                    {f.note && <span className="block text-[12px] text-slate-500">{f.note}</span>}
                    {f.reason && <span className="block">Our answer: {f.reason}</span>}
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Pill tone={FILE_STATUS[f.status].tone}>{FILE_STATUS[f.status].text}</Pill>
                    <span className="text-[11px] text-slate-500">
                      {f.status === "waiting" && "since "}
                      {formatDayWords(businessDayOf(f.decidedAt ?? f.sentAt))}
                    </span>
                    {isAgent && f.status === "waiting" && (
                      <Button size={size} danger aria-label={`Withdraw ${f.fileName}`} onClick={() => setLeaving(f)}>
                        Withdraw
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {sent.length + shown.length === 0 && <p className={`${EMPTY_STATE} m-0`}>No file was sent yet.</p>}
        {(files.more || severalBoxes) && <p className={`${HINT} m-0 px-4 py-3`}>{[files.more && "Older files are not listed.", severalBoxes && "Files of a box are sent from its sailing's page."].filter(Boolean).join(" ")}</p>}
      </SectionCard>
      {preview.modal}
      {sends && <AgentFileModal open={open} onClose={() => setOpen(false)} places={places} />}
      <ConfirmModal open={leaving !== null} onClose={() => setLeaving(null)} onConfirm={() => void confirm()} loading={withdraw.isPending} danger title="Withdraw this file?" description="We no longer see it, and it is deleted. You can send it again." confirmLabel="Withdraw" />
    </>
  );
}

"use client";

import { useState } from "react";
import { Button, Modal, Tooltip } from "antd";
import { SectionCard } from "@/components/SectionCard";
import { apiErrorMessage } from "@/lib/api";
import { businessDateTime } from "@/lib/date";
import { downloadDataUrl, formatFileSize } from "@/lib/files";
import { useToast } from "@/lib/toast";
import { fetchHaulierCertificate, useHaulierSelfApproval, type HaulierCertificateKind, type HaulierDetail } from "@/hooks/useTrucking";
import { HINT, LINK } from "@/styles/ui";
import { approvalProblem, approvalText, CERTIFICATE_LABELS, latestCertificates, neededCertificates } from "../../_lib/hauliers";
import { fileDataUrl } from "../../_lib/tariffUpload";
import { readUpload, uploadProblem } from "../../_lib/uploads";

interface HaulierApprovalCardProps {
  haulier: HaulierDetail;
  manager: boolean;
  /** The form has unsaved changes: the approval is of the profile as saved */
  dirty: boolean;
  addCertificate: (req: { kind: HaulierCertificateKind; fileName: string; fileBase64: string }) => Promise<unknown>;
  approve: (version: number) => Promise<unknown>;
  busy: boolean;
}

const KINDS: HaulierCertificateKind[] = ["INSURANCE", "LICENCE", "ADR"];

// The haulier's approval (Owl Council 3, D17, H5): any user prepares the profile and attaches its insurance
// certificate, licence (koncese) and - for ADR - the ADR certificate; a manager who did not prepare it approves it, and only then do its
// insurance, licence, ADR and preferred lanes count. A change after that waits for a new approval.
export const HaulierApprovalCard = ({ haulier, manager, dirty, addCertificate, approve, busy }: HaulierApprovalCardProps) => {
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const p = haulier.profile;
  const latest = latestCertificates(p.certificates);
  const needed = neededCertificates(p);
  const selfApproval = useHaulierSelfApproval(haulier.customerId, p.version, { enabled: manager });
  const problem = approvalProblem(p, { manager, dirty, selfApproval, companyApproval: haulier.companyApproval, issues: haulier.issues });
  const notScreened = haulier.issues.find((i) => i.code === "not_screened" || i.code === "screening_due");

  const handleUpload = async (kind: HaulierCertificateKind, file: File | undefined) => {
    if (!file) return;
    const bad = uploadProblem(file, { imagesAndPdfOnly: true });
    if (bad) return void toast.error(bad);
    try {
      await addCertificate({ kind, ...(await readUpload(file)) });
      toast.success(`${CERTIFICATE_LABELS[kind]} attached`);
    } catch (e) {
      toast.error(`Could not attach it: ${apiErrorMessage(e)}`);
    }
  };
  const handleDownload = async (id: string, name: string) => {
    try {
      const file = await fetchHaulierCertificate(haulier.customerId, id);
      downloadDataUrl(fileDataUrl({ ...file, contentType: file.contentType || "application/pdf" }), file.fileName || name);
    } catch (e) {
      toast.error(`Could not download it: ${apiErrorMessage(e)}`);
    }
  };
  const handleApprove = async () => {
    try {
      await approve(p.version);
      toast.success(`${haulier.companyName} approved`);
      setConfirming(false);
    } catch (e) {
      toast.error(`Could not approve: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <SectionCard
      title="Approval and certificates"
      extra={
        <Tooltip title={problem ?? undefined}>
          <span className="inline-flex">
            <Button size="small" type="primary" disabled={!!problem || busy} onClick={() => setConfirming(true)}>
              Approve…
            </Button>
          </span>
        </Tooltip>
      }
    >
      <div className="flex flex-col gap-3">
        <p className={`m-0 text-[13px] ${!p.approval || p.pendingApproval.length ? "text-amber-700" : "text-slate-700"}`}>
          {approvalText(p)}
          {p.approval && !p.approval.legacy && ` ${businessDateTime(p.approval.at)}.`}
        </p>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {KINDS.filter((k) => k !== "ADR" || p.adrCapable || latest.ADR).map((kind) => {
            const c = latest[kind];
            return (
              <li key={kind} className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="min-w-[230px] font-medium text-slate-700">
                  {CERTIFICATE_LABELS[kind]}
                  {needed.includes(kind) && !c && <span className="ml-1 text-red-600">— needed</span>}
                </span>
                {c ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <button type="button" className={`${LINK} border-0 bg-transparent p-0 text-left font-semibold`} onClick={() => void handleDownload(c.id, c.fileName)}>
                      {c.fileName}
                    </button>
                    <span className={HINT}>
                      {formatFileSize(c.sizeBytes)} · {c.uploadedBy} · {businessDateTime(c.uploadedAt)}
                    </span>
                  </span>
                ) : (
                  <span className={HINT}>none on file</span>
                )}
                <label className={`${LINK} ml-auto cursor-pointer text-[12px] font-semibold ${p.version === 0 ? "pointer-events-none opacity-50" : ""}`}>
                  {c ? "Replace…" : "Attach…"}
                  <input
                    type="file"
                    aria-label={`Attach the ${CERTIFICATE_LABELS[kind].toLowerCase()}`}
                    accept=".pdf,application/pdf,image/*"
                    className="sr-only"
                    disabled={busy || p.version === 0}
                    onChange={(e) => {
                      void handleUpload(kind, e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </li>
            );
          })}
        </ul>
        <p className={`m-0 ${HINT}`}>Any user prepares the profile and attaches its certificates; another manager checks them against the profile and approves it — never the one
          who prepared it since the last approval (a superadmin may).</p>
      </div>
      <Modal
        open={confirming}
        title={`Approve ${haulier.companyName}`}
        okText="Approve"
        confirmLoading={busy}
        onOk={() => void handleApprove()}
        onCancel={() => setConfirming(false)}
        destroyOnHidden
      >
        <p className="mt-0 text-[13px] text-slate-700">
          You confirm the certificates on file match the profile: insured to {p.insuranceValidTo ?? "—"}, licence {p.licenceUnlimited ? "unlimited" : `to ${p.licenceValidTo ?? "—"}`}
          {p.adrCapable ? ", ADR-capable" : ""}, {p.preferredLanes.length} preferred lane{p.preferredLanes.length === 1 ? "" : "s"}. From now on these count for its trips and prices; your name
          and the time are kept.
        </p>
        {notScreened && <p className="mb-0 text-[13px] text-amber-700">{notScreened.message}. Approving does not stand for a screening.</p>}
      </Modal>
    </SectionCard>
  );
};

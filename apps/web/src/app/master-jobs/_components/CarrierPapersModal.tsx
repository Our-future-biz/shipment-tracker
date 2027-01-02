"use client";

import { useState } from "react";
import { Alert, Button, Input, Select, Spin } from "antd";
import { AppModal } from "@/components/AppModal";
import { PillTabs } from "@/components/SectionCard";
import { useCarrierPapers } from "@/hooks/useMasterJobFilings";
import { apiErrorMessage } from "@/lib/api";
import { downloadCsv } from "@/lib/csv";
import { businessToday, formatDate } from "@/lib/date";
import { loadListFileName, manifestCells } from "@/lib/loadList";
import { downloadLoadListPdf, NO_FONT_WORDS } from "@/lib/loadListPdf";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { downloadCarrierPaperPdf } from "../_lib/carrierPaperPdf";
import { VGM_METHODS, manifestLacks, manifestOf, manifestText, paperCells, paperText, shippingInstructionOf, typedKg, usualFreight, usualVgm, vgmKey, vgmListOf, type CarrierPapers, type TypedForSi, type TypedForVgm } from "../_lib/carrierPapers";

type Kind = "si" | "vgm" | "manifest";
const KINDS: { key: Kind; label: string }[] = [
  { key: "si", label: "Shipping instruction" },
  { key: "vgm", label: "VGM list" },
  { key: "manifest", label: "Cargo manifest" },
];

/** The papers for the carrier (Council Outlay 17, E2): what each lacks, its text to paste, a PDF and a file for Excel. The app sends none. `byRail`: a train takes no VGM list. */
export function CarrierPapersModal({ masterJobId, byRail, onClose }: { masterJobId: string; byRail: boolean; onClose: () => void }) {
  const { data, isPending, error, refetch } = useCarrierPapers(masterJobId);
  if (data) return <Papers papers={data} byRail={byRail} onClose={onClose} />;
  return (
    <AppModal open onClose={onClose} size="large" title="For the carrier" footer={<Button onClick={onClose}>Close</Button>}>
      {isPending ? (
        <div className="flex justify-center py-8">
          <Spin />
        </div>
      ) : (
        <p className="m-0 text-[13px] text-slate-700" role="alert">
          The master job could not be read - {apiErrorMessage(error)}.{" "}
          <Button size="small" onClick={() => void refetch()}>
            Retry
          </Button>
        </p>
      )}
    </AppModal>
  );
}

function Papers({ papers, byRail, onClose }: { papers: CarrierPapers; byRail: boolean; onClose: () => void }) {
  const message = useMessages();
  const [kind, setKind] = useState<Kind>("si");
  const [si, setSi] = useState<TypedForSi>(() => ({ notify: "", freight: usualFreight(papers) }));
  const [vgm, setVgm] = useState<TypedForVgm>({ kg: {}, method: "", person: "" });
  const [making, setMaking] = useState(false);

  const made = madeOf(papers, kind, si, vgm);
  const name = KINDS.find((k) => k.key === kind)!.label;
  const fileName = loadListFileName(`${name} ${papers.masterJob.mczNumber}`);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made.text);
      message.success("Copied to clipboard");
    } catch {
      message.error("Could not copy the text");
    }
  };
  const download = async () => {
    setMaking(true);
    try {
      if (await made.pdf(`${fileName}.pdf`)) message.success(`${name} downloaded`);
      else message.warning(`${name} downloaded. ${NO_FONT_WORDS}`);
    } catch {
      message.error("The PDF could not be made. Try again.");
    } finally {
      setMaking(false);
    }
  };
  const leftOut = [
    { what: "Cancelled", jobs: papers.rows.filter((r) => !r.counted) },
    { what: "Short-shipped", jobs: papers.rows.filter((r) => r.counted && r.loadState === "short_shipped") },
  ].filter((l) => l.jobs.length > 0);

  return (
    <AppModal
      open
      onClose={onClose}
      size="large"
      title="For the carrier"
      subtitle={`${papers.masterJob.mczNumber}: nothing is sent from here, and what you type here is not kept.`}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button onClick={() => void copy()}>Copy text</Button>
          <Button onClick={() => downloadCsv(`${fileName}.csv`, made.cells)}>For Excel</Button>
          <Button type="primary" loading={making} onClick={() => void download()}>
            Download PDF
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        <PillTabs tabs={byRail ? KINDS.filter((k) => k.key !== "vgm") : KINDS} active={kind} onChange={setKind} />
        {kind === "si" && (
          <div className="grid grid-cols-[1fr_180px] gap-3 max-md:grid-cols-1">
            <label className="block">
              <span className={`${LABEL_TEXT} mb-1 block`}>Notify Party</span>
              <Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} maxLength={500} value={si.notify} onChange={(e) => setSi({ ...si, notify: e.target.value })} placeholder="Name and address, or Same as consignee" />
            </label>
            <div>
              <span className={`${LABEL_TEXT} mb-1 block`}>Freight</span>
              <Select aria-label="Freight" className="w-full" allowClear value={si.freight || undefined} onChange={(freight?: string) => setSi({ ...si, freight: freight ?? "" })} options={["Prepaid", "Collect"].map((value) => ({ value }))} />
            </div>
          </div>
        )}
        {kind === "vgm" && (
          <>
            <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <label className="block">
                <span className={`${LABEL_TEXT} mb-1 block`}>Authorised Person</span>
                <Input maxLength={200} value={vgm.person} onChange={(e) => setVgm({ ...vgm, person: e.target.value })} />
              </label>
              <div>
                <span className={`${LABEL_TEXT} mb-1 block`}>Method</span>
                <Select aria-label="Method" className="w-full" allowClear value={vgm.method || undefined} onChange={(method?: string) => setVgm({ ...vgm, method: method ?? "" })} options={VGM_METHODS.map((value) => ({ value }))} />
              </div>
            </div>
            {papers.containers.map((c, i) => {
              const key = vgmKey(c, i);
              return (
                <label key={key} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="w-[150px] font-medium text-slate-900">{c.containerNumber || `Container ${i + 1}`}</span>
                  <Input className="!w-[140px]" inputMode="decimal" suffix="kg" maxLength={20} aria-label={`VGM of ${c.containerNumber || `container ${i + 1}`}`} value={vgm.kg[key] ?? String(usualVgm(c) ?? "")} onChange={(e) => setVgm({ ...vgm, kg: { ...vgm.kg, [key]: e.target.value } })} />
                  <span className={HINT}>{vgmSource(c, vgm.kg[key])}</span>
                </label>
              );
            })}
            {!papers.warehouseRead && <Alert type="warning" showIcon message="The Warehouse could not be asked for the VGMs it sent." />}
          </>
        )}
        {made.missing.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            message="Missing before you send it"
            description={
              <ul className="m-0 pl-4">
                {made.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            }
          />
        ) : (
          <Alert type="success" showIcon message="Nothing is missing" />
        )}
        {leftOut.map(({ what, jobs }) => (
          <p key={what} className={`${HINT} m-0`}>
            {what}, left out: {jobs.map((j) => j.jobNumber).join(", ")}
          </p>
        ))}
        <pre className="m-0 max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 p-3 font-sans text-[12px] text-slate-800" aria-label="The text to paste">
          {made.text}
        </pre>
      </div>
    </AppModal>
  );
}

/** Where the VGM in the field is from. */
function vgmSource(c: CarrierPapers["containers"][number], typed: string | undefined): string {
  const usual = usualVgm(c);
  if (usual === null) return "Not weighed in our Warehouse";
  const asItIs = typed === undefined || typedKg(typed) === usual;
  if (c.vgm?.differs && c.vgm.nowKg !== null) return `The Warehouse sent ${usual} kg and weighs ${c.vgm.nowKg} kg now`;
  if (c.vgm) return asItIs ? "As the Warehouse sent it" : `The Warehouse sent ${usual} kg`;
  return asItIs ? "As in the container plan" : `The container plan has ${usual} kg`;
}

function madeOf(papers: CarrierPapers, kind: Kind, si: TypedForSi, vgm: TypedForVgm): { missing: string[]; text: string; cells: string[][]; pdf: (fileName: string) => Promise<boolean> } {
  const today = businessToday();
  if (kind === "manifest") {
    const lists = manifestOf(papers, today, formatDate);
    return { missing: manifestLacks(papers, lists), text: manifestText(lists), cells: manifestCells(lists), pdf: (fileName) => downloadLoadListPdf(lists, fileName) };
  }
  const { paper, missing } = kind === "si" ? shippingInstructionOf(papers, si, today, formatDate) : vgmListOf(papers, vgm, today, formatDate);
  return { missing, text: paperText(paper), cells: paperCells(paper), pdf: (fileName) => downloadCarrierPaperPdf(paper, fileName) };
}

"use client";

import { useId, useState } from "react";
import { apiErrorMessage } from "@/lib/api";
import { formatFileSize } from "@/lib/files";
import type { PublicPod } from "@/hooks/useTruckingConsignments";
import { POD_ACCEPT, readUpload, uploadProblem } from "@/app/trucking/_lib/uploads";
import { POD_WORD_LABELS, deliveredAtToSend, podFormProblem, pragueTimeNote, type PodWord } from "../_lib/publicOrder";
import { PORTAL_INPUT, PORTAL_LABEL, PORTAL_PRIMARY, PORTAL_SECONDARY } from "../_lib/portalStyles";
import { Bi } from "./Bi";
import { PortalCard } from "./PortalCard";

interface HaulierPodFormProps {
  busy: boolean;
  onUpload: (req: PublicPod) => Promise<unknown>;
  /** What the file picker offers (default: photos and PDFs by type and extension). */
  accept?: string;
  /** Adds a "Take a photo" button that opens the phone's camera straight away. */
  withCamera?: boolean;
  /** The delivery is not stamped yet: the form asks when it was delivered (default). */
  deliveryTimeRequired?: boolean;
}

const WORDS: PodWord[] = ["CLEAN", "REMARKS"];

// The signed CMR or delivery note (photo or PDF, up to 10 MB) with who took the goods, when, and
// whether the document carries remarks (Owl Council 3, R9 · C2): our team then checks the POD.
export const HaulierPodForm = ({ busy, onUpload, accept = POD_ACCEPT, withCamera = false, deliveryTimeRequired = true }: HaulierPodFormProps) => {
  const [file, setFile] = useState<File | null>(null);
  const [receiver, setReceiver] = useState("");
  const [deliveredAt, setDeliveredAt] = useState("");
  const [word, setWord] = useState<PodWord | null>(null);
  // The portal shows one form per stop: each form's radios are a group of their own, or ticking one stop's word unticks another's.
  const wordGroup = useId();
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileProblem = file ? uploadProblem(file, { imagesAndPdfOnly: true }) : null;
  const at = deliveryTimeRequired ? deliveredAtToSend(deliveredAt) : null;
  const problem = podFormProblem({ hasFile: !!file, receiverName: receiver, deliveredAt: at, deliveredAtNeeded: deliveryTimeRequired, word, remarks });

  const handleSubmit = async () => {
    if (!file || problem || fileProblem || !word) return;
    setError(null);
    try {
      await onUpload({ ...(await readUpload(file)), receiverName: receiver.trim(), deliveredAt: at, condition: word, remarks: word === "REMARKS" ? remarks.trim() : "" });
    } catch (e) {
      setError(apiErrorMessage(e));
    }
  };

  return (
    <PortalCard title={<Bi text={{ cs: "Nahrát doklad o doručení (POD)", en: "Upload the proof of delivery (POD)" }} />}>
      <p className="mb-3 mt-0 text-[13px] text-slate-500">
        <Bi text={{ cs: "Fotka nebo PDF podepsaného CMR / dodacího listu, max. 10 MB.", en: "A photo or PDF of the signed CMR / delivery note, up to 10 MB." }} />
      </p>
      <label className="block">
        <span className={PORTAL_LABEL}>
          <Bi text={{ cs: "Soubor", en: "File" }} />
        </span>
        <input type="file" accept={accept} className="block w-full text-[14px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {withCamera && (
        <label className={`${PORTAL_SECONDARY} mt-2`}>
          <Bi text={{ cs: "Vyfotit doklad", en: "Take a photo" }} />
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
      )}
      {file && (
        <p className={`mb-0 mt-1 text-[13px] ${fileProblem ? "text-red-600" : "text-slate-500"}`}>
          {file.name} · {formatFileSize(file.size)}
          {fileProblem ? ` — ${fileProblem}` : ""}
        </p>
      )}
      <label className="mt-3 block">
        <span className={PORTAL_LABEL}>
          <Bi text={{ cs: "Jméno příjemce", en: "Receiver's name" }} />
        </span>
        <input className={PORTAL_INPUT} value={receiver} onChange={(e) => setReceiver(e.target.value)} />
      </label>
      {deliveryTimeRequired && (
        <label className="mt-3 block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "Doručeno (den a čas)", en: "Delivered at (day and time)" }} />
          </span>
          <input type="datetime-local" required className={`${PORTAL_INPUT} min-h-11`} value={deliveredAt} onChange={(e) => setDeliveredAt(e.target.value)} />
          {at && (
            <span className="mt-1 block text-[13px] text-slate-500">
              <Bi text={pragueTimeNote(at)} />
            </span>
          )}
        </label>
      )}
      <fieldset className="mt-3 border-0 p-0">
        <legend className={PORTAL_LABEL}>
          <Bi text={{ cs: "Má doklad výhrady?", en: "Does the document have remarks?" }} />
        </legend>
        {WORDS.map((w) => (
          <label key={w} className="mt-1 flex min-h-11 cursor-pointer items-start gap-2 text-[14px]">
            <input type="radio" name={wordGroup} className="mt-1" checked={word === w} onChange={() => setWord(w)} />
            <Bi text={POD_WORD_LABELS[w]} />
          </label>
        ))}
      </fieldset>
      {word === "REMARKS" && (
        <label className="mt-2 block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "Jaké výhrady doklad má", en: "What the remarks say" }} />
          </span>
          <textarea className={`${PORTAL_INPUT} min-h-20`} maxLength={1000} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </label>
      )}
      {problem && file && (
        <p className="mb-0 mt-2 text-[13px] text-red-600">
          <Bi text={problem} />
        </p>
      )}
      {error && <p className="mb-0 mt-2 text-[13px] text-red-600">{error}</p>}
      <button
        type="button"
        disabled={busy || !!problem || !!fileProblem}
        onClick={handleSubmit}
        className={`${PORTAL_PRIMARY} mt-4`}
      >
        {busy ? <Bi text={{ cs: "Nahrávám…", en: "Uploading…" }} /> : <Bi text={{ cs: "Odeslat POD", en: "Send POD" }} />}
      </button>
    </PortalCard>
  );
};

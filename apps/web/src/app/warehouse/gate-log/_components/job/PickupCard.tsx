"use client";

import { useState } from "react";
import { CarOutlined } from "@ant-design/icons";
import type { GateMovement } from "@/hooks/useGateLog";
import { useInvoiceProfile } from "@/hooks/useInvoiceProfile";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { pickupNotice, pickupReadyWords } from "../../_lib/releaseProof";
import { btnDefault, Section } from "./fields";
import { HandoverKeep } from "./HandoverKeep";

// The pick-up on the record (Owl Council 2, S9 and C12). Before the release: whether the cargo is
// ready for pick-up - every release line clear but the driver's PIN - or what it still waits for,
// and, once ready, the notice to the customer to copy into an e-mail (the app sends nothing). After
// the release: who took the cargo - the driver, the plate, the ID's last digits and the signature.
export function PickupCard({ m }: { m: GateMovement }) {
  const toast = useToast();
  const [shown, setShown] = useState(false);
  const h = m.handover ?? null;
  // Who signs the notice: the name on our invoices, else the one the company is registered under in the app.
  const { company } = useAuth();
  const { profile } = useInvoiceProfile();
  const ourCompany = profile?.companyName.trim() || company?.name || "";

  if (h)
    return (
      <Section title="Taken by" icon={<CarOutlined />}>
        <dl className="m-0 grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className={LABEL_TEXT}>Driver</dt>
          {/* Erased 12 months after the release (Test Council S5-Q3): the plate and the day stay. */}
          <dd className="m-0 font-semibold text-slate-900">{h.erasedAt ? <span className="font-normal text-slate-500">removed after 12 months</span> : h.driver}</dd>
          <dt className={LABEL_TEXT}>Plate</dt>
          <dd className="m-0">
            {h.plate}
            {h.plateCheck === "matches" && <span className="ml-1.5 text-[12px] text-emerald-700">the announced truck</span>}
            {h.plateCheck === "not_announced" && <span className="ml-1.5 text-[12px] text-slate-500">no truck was announced</span>}
            {h.plateCheck === "differs" && (
              <div className="text-[12px] text-amber-700">
                {h.plateNoted ? "Not the truck noted on the record" : "Not the announced truck"}: {h.plateReason}
              </div>
            )}
          </dd>
          <dt className={LABEL_TEXT}>ID</dt>
          <dd className="m-0">{h.erasedAt ? <span className="text-slate-500">removed</span> : `…${h.idLast}`}</dd>
        </dl>
        {h.signature && (
          // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise
          <img src={h.signature} alt={`Signature of ${h.driver}`} className="mt-3 h-[90px] w-full max-w-[320px] rounded-md border border-slate-200 bg-white object-contain" />
        )}
        <p className={`${HINT} m-0 mt-2`}>
          Released by {h.by || "—"} · {businessDateTime(h.at)}
        </p>
        {/* How long the driver's details stay, and a manager's "keep for a claim" (Review 5, M3). */}
        <HandoverKeep m={m} />
      </Section>
    );

  // With the money as the release would judge it (Test Council S5-01) and who collects (S5-02).
  const ready = pickupReadyWords(m.pickupWaitingFor, m.pickupCollection);
  if (!ready) return null;
  const notice = pickupNotice(m, ourCompany);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${notice.subject}\n\n${notice.body}`);
      toast.success("Notice copied - paste it into an e-mail to the customer");
    } catch {
      setShown(true);
      toast.info("Copying is not allowed here: select the notice below and copy it");
    }
  };

  return (
    <Section title="Pick-up" icon={<CarOutlined />}>
      <p className={`m-0 text-[13px] font-semibold ${ready.ready && (ready.notice || m.pickupCollection === "us") ? "text-emerald-700" : "text-amber-700"}`}>{ready.text}</p>
      {/* The notice asks the customer for a haulier and a plate: offered only when the customer collects. */}
      {ready.notice && (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnDefault} onClick={copy}>
              Copy notice to the customer
            </button>
            <button type="button" className={btnDefault} onClick={() => setShown((on) => !on)}>
              {shown ? "Hide notice" : "Show notice"}
            </button>
          </div>
          {shown && (
            <pre className="m-0 mt-3 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-sans text-[12px] text-slate-700">{`${notice.subject}\n\n${notice.body}`}</pre>
          )}
          <p className={`${HINT} m-0 mt-2`}>The app sends nothing: copy the notice into an e-mail. The customer&apos;s tracking link says &quot;Ready for pick-up&quot; too.</p>
        </>
      )}
    </Section>
  );
}

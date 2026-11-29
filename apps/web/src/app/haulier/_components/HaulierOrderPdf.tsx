"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/api";
import { downloadDataUrl, fileDataUrl } from "@/lib/files";
import { fetchPublicTransportOrderPdf } from "@/hooks/useTruckingConsignments";
import { PORTAL_SECONDARY } from "../_lib/portalStyles";
import { Bi } from "./Bi";

// The order's PDF as the haulier keeps it, without the pick-up PIN and the link (Owl Council 3, D27).
export const HaulierOrderPdf = ({ token }: { token: string }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleDownload = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await fetchPublicTransportOrderPdf(token);
      downloadDataUrl(fileDataUrl(file, "application/pdf"), file.fileName);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-1">
      <button type="button" disabled={busy} onClick={handleDownload} className={PORTAL_SECONDARY}>
        <Bi text={{ cs: "Stáhnout objednávku (PDF)", en: "Download the order (PDF)" }} />
      </button>
      {error && <p className="m-0 text-[13px] text-red-600">{error}</p>}
    </div>
  );
};

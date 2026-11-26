"use client";

import { useState } from "react";
import { Button, Input, Modal, Radio } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { warehouseRecordKeys } from "@/hooks/warehouseKeys";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT, REF } from "@/styles/ui";
import { Badge, errorMessage } from "@/app/warehouse-concept/gate-log/_lib/gate";

// "From a master job" (Owl Council 2, L7 / W9: one box, three records - the warehouse container asked
// for the Master Job's booking, Master B/L and vessel all over again, with "Master job" as free text).
// The container is made from one of the Master Job's container lines: nothing is typed again, the
// houses on the line are offered first in the house picker, and the seal recorded at the close goes
// back onto the line.
export function FromMasterJobModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [mcz, setMcz] = useState("");
  const [box, setBox] = useState<interfaces.MasterJobBoxItem | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [busy, setBusy] = useState<"find" | "make" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setMcz("");
    setBox(null);
    setLine(null);
    setError(null);
    onClose();
  };
  const find = async () => {
    setBusy("find");
    setError(null);
    try {
      const { masterJob } = await api.warehouseConcept.warehouseMasterJobBox({ mcz: mcz.trim() });
      setBox(masterJob);
      setLine(masterJob.containers.find((c) => !c.inWarehouse)?.containerNumber ?? null);
    } catch (e) {
      setBox(null);
      setError(errorMessage(e, "The master job could not be read"));
    } finally {
      setBusy(null);
    }
  };
  const make = async () => {
    if (!box || !line) return;
    setBusy("make");
    try {
      const { container } = await api.warehouseConcept.warehouseContainerFromMasterJob({ mczNumber: box.mczNumber, containerNumber: line });
      await queryClient.invalidateQueries({ queryKey: warehouseRecordKeys.of("containers") });
      toast.success(`Container ${container.number} made from master job ${box.mczNumber}`);
      close();
      onCreated(container.id);
    } catch (e) {
      setError(errorMessage(e, "The container could not be made"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open={open} title="Container from a master job" onCancel={close} footer={null} destroyOnHidden>
      <p className={`${HINT} mt-0`}>The container takes its number, type, booking, Master B/L, vessel and Port of Discharge from the master job. The houses on its line come first in the house picker.</p>
      <div className="flex gap-2">
        <Input aria-label="Master job number" placeholder="MCZ number, e.g. MCZCONSOL00000030" value={mcz} onChange={(e) => setMcz(e.target.value)} onPressEnter={() => mcz.trim() && void find()} />
        <Button onClick={() => void find()} loading={busy === "find"} disabled={!mcz.trim()}>
          Find
        </Button>
      </div>
      {error && (
        <p className="mb-0 mt-2 text-[13px] text-red-600" role="alert">
          {error}
        </p>
      )}
      {box && (
        <div className="mt-3">
          <div className="text-[13px] text-slate-700">
            <span className={`${REF} font-semibold`}>{box.mczNumber}</span> · {box.tradeDirection || "—"} · Booking {box.bookingNumber || "—"} · MBL {box.masterBolNumber || "—"} · {[box.vessel, box.voyage].filter(Boolean).join(" ") || "no vessel yet"}
          </div>
          {box.containers.length === 0 ? (
            <p className={`${HINT} mb-0 mt-2`}>The master job lists no containers yet — add them there (with the Master B/L), then come back.</p>
          ) : (
            <>
              <div className={`${LABEL_TEXT} mt-3 mb-1`}>Which container</div>
              <Radio.Group className="flex flex-col gap-1" value={line} onChange={(e) => setLine(e.target.value)}>
                {box.containers.map((c) => (
                  <Radio key={c.containerNumber} value={c.containerNumber} disabled={!!c.inWarehouse}>
                    <span className={`${REF} font-semibold`}>{c.containerNumber}</span> · {c.type || "type —"} · {c.houses} house{c.houses === 1 ? "" : "s"}
                    {c.sealNumber ? ` · seal ${c.sealNumber}` : ""}
                    {c.inWarehouse && (
                      <Badge tone="" className="ml-1.5">
                        in the warehouse already
                      </Badge>
                    )}
                  </Radio>
                ))}
              </Radio.Group>
              <div className="mt-4 flex justify-end gap-2">
                <Button onClick={close}>Cancel</Button>
                <Button type="primary" onClick={() => void make()} loading={busy === "make"} disabled={!line}>
                  Make the container
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

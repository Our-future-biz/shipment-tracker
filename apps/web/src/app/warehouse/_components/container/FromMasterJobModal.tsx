"use client";

import { useRef, useState } from "react";
import { Button, Input, Modal, Radio } from "antd";
import { useMasterJobBox, type MasterJobBox } from "@/hooks/useMasterJobBox";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT, REF } from "@/styles/ui";
import { errorMessage } from "@/app/warehouse/gate-log/_lib/gate";
import { btnInline } from "@/app/warehouse/gate-log/_components/job/fields";
import { directionKnown } from "@/app/warehouse/_lib/containerSeam";
import { CONTAINER_DIRECTIONS } from "./containerForm";

// "From a master job" (Owl Council 2, L7 / W9: one box, three records - the warehouse container asked
// for the Master Job's booking, Master B/L and vessel all over again, with "Master job" as free text).
// The container is made from one of the Master Job's container lines: nothing is typed again, the
// houses on the line are offered first in the house picker, and the seal recorded at the close goes
// back onto the line.
export function FromMasterJobModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToast();
  const { find: findBox, make: makeContainer } = useMasterJobBox();
  const [mcz, setMcz] = useState("");
  const [box, setBox] = useState<MasterJobBox | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [direction, setDirection] = useState<string | null>(null);
  const [busy, setBusy] = useState<"find" | "make" | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Another number is another master job: what the last one found is not offered under it.
  const typeMcz = (value: string) => {
    setMcz(value);
    setBox(null);
    setLine(null);
    setDirection(null);
    setError(null);
  };
  // Counts the searches: the answer to one whose dialog was closed meanwhile is not shown in the next one.
  const asked = useRef(0);
  const close = () => {
    asked.current++;
    setBusy(null);
    typeMcz("");
    onClose();
  };
  const askDirection = !!box && !directionKnown(box.tradeDirection);
  const find = async () => {
    const mine = ++asked.current;
    setBusy("find");
    setError(null);
    setDirection(null);
    try {
      const masterJob = await findBox(mcz.trim());
      if (mine !== asked.current) return;
      setBox(masterJob);
      setLine(masterJob.containers.find((c) => !c.inWarehouse)?.containerNumber ?? null);
    } catch (e) {
      if (mine !== asked.current) return;
      setBox(null);
      setError(errorMessage(e, "The master job could not be read"));
    }
    setBusy(null);
  };
  const make = async () => {
    if (!box || !line || (askDirection && !direction)) return;
    setBusy("make");
    try {
      const { container } = await makeContainer({ mczNumber: box.mczNumber, containerNumber: line, ...(askDirection && direction ? { direction } : {}) });
      toast.success(`Container ${container.number} made from master job ${box.mczNumber}`);
      close();
      onCreated(container.id);
    } catch (e) {
      setError(errorMessage(e, "The container could not be made"));
    } finally {
      setBusy(null);
    }
  };

  const openExisting = (id: string) => {
    close();
    onCreated(id);
  };

  return (
    // Not closed while the container is being made: that is not stopped by it, and the app then goes to the new container.
    <Modal open={open} title="Container from a master job" onCancel={() => busy !== "make" && close()} closable={busy !== "make"} footer={null} destroyOnHidden>
      <p className={`${HINT} mt-0`}>The container takes its number, type, booking, Master B/L, vessel and Port of Discharge from the master job. The houses on its line come first in the house picker.</p>
      <div className="flex gap-2">
        <Input
          aria-label="Master job number"
          placeholder="MCZ number, e.g. MCZCONSOL00000030"
          maxLength={40}
          value={mcz}
          disabled={busy !== null}
          onChange={(e) => typeMcz(e.target.value)}
          onPressEnter={() => mcz.trim() && void find()}
        />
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
                  <div key={c.containerNumber} className="flex flex-wrap items-center">
                    <Radio value={c.containerNumber} disabled={!!c.inWarehouse}>
                      <span className={`${REF} font-semibold`}>{c.containerNumber}</span> · {c.type || "type —"} · {c.houses} house{c.houses === 1 ? "" : "s"}
                      {c.cancelled ? ` (+ ${c.cancelled} cancelled)` : ""}
                      {/* Not of one in the warehouse: its door seal may still have to be read blind (sealShown). */}
                      {c.sealNumber && !c.inWarehouse ? ` · seal ${c.sealNumber}` : ""}
                    </Radio>
                    {c.inWarehouse && (
                      <button type="button" className={btnInline} disabled={busy === "make"} onClick={() => openExisting(c.inWarehouse!)}>
                        In the warehouse already — open it
                      </button>
                    )}
                  </div>
                ))}
              </Radio.Group>
              {askDirection && (
                <>
                  <div className={`${LABEL_TEXT} mt-3 mb-1`}>What happens with it here</div>
                  <p className={`${HINT} mb-1 mt-0`}>The master job is {box.tradeDirection ? `${box.tradeDirection}, neither Import nor Export` : "without a Trade Direction"}.</p>
                  <Radio.Group className="flex flex-col gap-1" value={direction} onChange={(e) => setDirection(e.target.value)} aria-label="Unloading or loading">
                    {CONTAINER_DIRECTIONS.map((d) => (
                      <Radio key={d.value} value={d.value}>
                        {d.label}
                      </Radio>
                    ))}
                  </Radio.Group>
                </>
              )}
              <div className="mt-4 flex justify-end gap-2">
                <Button onClick={close} disabled={busy === "make"}>
                  Cancel
                </Button>
                <Button type="primary" onClick={() => void make()} loading={busy === "make"} disabled={!line || (askDirection && !direction)}>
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

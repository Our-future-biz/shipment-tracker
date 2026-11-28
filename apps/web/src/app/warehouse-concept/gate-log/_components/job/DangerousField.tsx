"use client";

import { useState } from "react";
import type { GateMovement } from "@/hooks/useGateLog";
import { useAuth } from "@/lib/auth/AuthContext";
import { isManager } from "../../_lib/gate";
import { YesNo } from "./fields";
import { ReasonModal } from "./ReleaseGatesPanel";

/** The fewest characters the server takes for the reason (warehouseConcept services/gateDangerous). */
export const DG_OFF_REASON_MIN = 5;

/**
 * Whether taking the dangerous-goods mark off this record asks a manager's reason (Test Council
 * S5-04): the record is marked dangerous and belongs to a shipment. Anyone could switch the mark
 * off, with no trace - and the stuffing plan and the phones then showed a DG house as any other.
 */
export const dangerousOffNeedsReason = (m: Pick<GateMovement, "dangerousGoods" | "shipmentId">, next: boolean): boolean => m.dangerousGoods === true && !next && !!m.shipmentId;

type Save = (data: { dangerousGoods: boolean; dangerousReason?: string }, opts?: { rethrow?: boolean }) => unknown;

// The IMO / DG mark of a gate record. Setting it is anyone's (the floor finds the labels) and is
// told to the shipment's people; taking it off a record linked to a shipment is a manager's, with
// a reason kept in the History. A plain user's try is sent as it is: the server says who may.
export function DangerousField({ m, save }: { m: GateMovement; save: Save }) {
  const { user } = useAuth();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <YesNo
        label="IMO / DG"
        value={m.dangerousGoods}
        neg="yes"
        onSave={(v) => {
          if (dangerousOffNeedsReason(m, v) && isManager(user)) setAsking(true);
          else save({ dangerousGoods: v });
        }}
      />
      <ReasonModal
        open={asking}
        title="Take the dangerous-goods mark off"
        hint="This cargo is marked dangerous goods and belongs to a shipment. The mark and your reason are kept in the record's History. If the shipment still says dangerous, the mark comes back from it."
        okText="Take the mark off"
        danger
        minLength={DG_OFF_REASON_MIN}
        onClose={() => setAsking(false)}
        // A refusal is rethrown, so the dialog stays open with the reason typed (ReasonModal).
        onSubmit={(reason) => Promise.resolve(save({ dangerousGoods: false, dangerousReason: reason }, { rethrow: true }))}
      />
    </>
  );
}

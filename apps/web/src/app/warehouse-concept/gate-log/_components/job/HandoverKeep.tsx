"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { GateMovement } from "@/hooks/useGateLog";
import { gateKeys } from "@/hooks/warehouseKeys";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { HINT } from "@/styles/ui";
import { errorMessage, isManager } from "../../_lib/gate";
import { btnDefault } from "./fields";
import { ReasonModal } from "./ReleaseGatesPanel";

/** The fewest characters the server takes for the reason (warehouseConcept services/handoverRetention). */
export const KEEP_REASON_MIN = 5;

/**
 * What the hand-over says of its keeping (Review 5, M3): kept for a claim (by whom, why), or that the
 * driver's details leave 12 months after the release unless a claim is open or a manager keeps them.
 */
export function keepWords(h: { erasedAt?: string; keptForClaim?: { by: string; at: string; reason: string } | null }, when: (iso: string) => string): string {
  if (h.erasedAt) return "The driver's name, ID digits and signature were removed 12 months after the release.";
  if (h.keptForClaim) return `Kept for a claim: ${h.keptForClaim.reason} · ${h.keptForClaim.by || "a manager"} · ${when(h.keptForClaim.at)}`;
  return "The driver's name, ID digits and signature are removed 12 months after the release - not while the job has an open claim, or a manager keeps them for one.";
}

// "Keep for a claim" under "Taken by": the signature is the proof of who took the cargo, and a claim
// may come months later, by e-mail. A manager keeps the hand-over (who, when and why are logged) and
// ends that the same way.
export function HandoverKeep({ m }: { m: GateMovement }) {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<"keep" | "end" | null>(null);
  const h = m.handover;
  const save = useMutation({
    mutationFn: (v: { keep: boolean; reason: string }) => api.warehouseConcept.gateHandoverKeep(m.id, v),
    onSuccess: (res) => {
      queryClient.setQueryData(gateKeys.one(res.movement.id), { movement: res.movement });
    },
  });
  if (!h) return null;
  const kept = !!h.keptForClaim;
  return (
    <>
      <p className={`${HINT} m-0 mt-2 ${kept ? "!text-amber-700" : ""}`}>{keepWords(h, businessDateTime)}</p>
      {isManager(user) && !h.erasedAt && (
        <button type="button" className={`${btnDefault} mt-2`} onClick={() => setAsking(kept ? "end" : "keep")}>
          {kept ? "No longer needed for the claim…" : "Keep for a claim…"}
        </button>
      )}
      <ReasonModal
        open={!!asking}
        title={asking === "end" ? "No longer needed for the claim" : "Keep the hand-over for a claim"}
        hint={
          asking === "end"
            ? "The driver's name, ID digits and signature may then be removed 12 months after the release. Who, when and why are kept in the record's History."
            : "The driver's name, ID digits and signature stay on this record until you end this. Say which claim. Who, when and why are kept in the record's History."
        }
        okText={asking === "end" ? "End the keeping" : "Keep"}
        minLength={KEEP_REASON_MIN}
        onClose={() => setAsking(null)}
        // A refusal is rethrown, so the dialog stays open with the reason typed (ReasonModal).
        onSubmit={(reason) =>
          save
            .mutateAsync({ keep: asking !== "end", reason })
            .then(() => toast.success(asking === "end" ? "No longer kept for the claim - logged on the record" : "Kept for the claim - logged on the record"))
            .catch((e) => {
              toast.error(errorMessage(e, "Could not save"));
              throw e;
            })
        }
      />
    </>
  );
}

"use client";

import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { useTrip, type TripDetail } from "@/hooks/useTruckingConsignments";
import { useAuth } from "@/lib/auth/AuthContext";
import { paperStopsText } from "../../_lib/consignments";
import { isTruckingManager } from "../../_lib/roles";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import { TransportOrderModal } from "./TransportOrderModal";
import { TripCancelModal } from "./TripCancelModal";
import { TripChargesModal } from "./TripChargesModal";
import { TripPriceModal } from "./TripPriceModal";

export type TripDialog = "print" | "send" | "confirm" | "cancel" | "swap" | "coverRelease" | "charges" | "price" | null;

interface TripDialogsProps {
  trip: TripDetail;
  dialog: TripDialog;
  onClose: () => void;
  /** After the haulier was taken off: plan the consignment with the next one */
  onSwapped?: () => void;
}

// The dialogs of a trip — print or send its transport order, record the haulier's confirmation,
// cancel it or swap its haulier — shared by the consignment page and the trip page.
export const TripDialogs = ({ trip, dialog, onClose, onSwapped }: TripDialogsProps) => {
  const toast = useToast();
  const { user } = useAuth();
  const { print, send, confirm, cancel, releaseCover, setCharges, reprice } = useTrip(trip.id);
  const reportAndRethrow = (what: string) => (e: unknown) => {
    toast.error(`${what}: ${apiErrorMessage(e)}`);
    throw e;
  };

  if (dialog === "print" || dialog === "send") return <TransportOrderModal mode={dialog} trip={trip} onClose={onClose} onPrint={print} onSend={send} />;
  if (dialog === "confirm") {
    const papers = paperStopsText(trip);
    return (
      <TruckingTextModal
        title="Record confirmation"
        hint={`The haulier confirmed ${trip.transportOrder?.number ?? "the transport order"} by phone or e-mail (a confirmation through the link is recorded by itself). Who confirmed and how is logged.`}
        placeholder="Who confirmed, and how (required)"
        okText="Record confirmation"
        second={
          papers
            ? {
                warning: `${papers}. ${isTruckingManager(user) ? "Give the trip to another haulier, or say why it may drive all the same: the reason is kept in the history." : "Only a manager can record its confirmation, with the reason."}`,
                placeholder: "Why it may drive all the same (required)",
                disabled: !isTruckingManager(user),
              }
            : undefined
        }
        onClose={onClose}
        onSubmit={(note, overrideReason) =>
          confirm({ note, ...(overrideReason ? { overrideReason } : {}) })
            .then(() => toast.success("Confirmation recorded"))
            .catch(reportAndRethrow("Could not record the confirmation"))
        }
      />
    );
  }
  if (dialog === "coverRelease") {
    return (
      <TruckingTextModal
        title={`Release ${trip.ref} above the haulier's cover`}
        hint={`The goods on this truck are worth more than ${trip.haulierName}'s approved cargo cover. Another manager than who booked the goods or planned the trip releases them. Release the order only when the gap is covered — the haulier bought extra cover for this load, say. Your name and the reason are kept; more goods later need a new release.`}
        placeholder="Why the goods may go (required)"
        okText="Release"
        onClose={onClose}
        onSubmit={(reason) =>
          releaseCover(reason)
            .then(() => toast.success(`${trip.ref} released above the cover`))
            .catch(reportAndRethrow("Could not release it"))
        }
      />
    );
  }
  if (dialog === "charges") {
    return (
      <TripChargesModal
        trip={trip}
        onClose={onClose}
        onSave={(req) =>
          setCharges(req)
            .then(() => toast.success(`Charges on ${trip.ref} saved`))
            .catch(reportAndRethrow("Could not save the charges"))
        }
      />
    );
  }
  if (dialog === "price") {
    // The dialog shows a refusal itself, beside what was typed.
    return <TripPriceModal trip={trip} onClose={onClose} onSave={(req) => reprice(req).then(() => toast.success(`Price of ${trip.ref} changed`))} />;
  }
  if (dialog === "cancel" || dialog === "swap") {
    const swap = dialog === "swap";
    return (
      <TripCancelModal
        trip={trip}
        swap={swap}
        onClose={onClose}
        onSubmit={(req) =>
          cancel(req)
            .then(() => {
              toast.success(swap ? `${trip.haulierName} taken off ${trip.ref} — plan the consignment with the next haulier` : `${trip.ref} cancelled`);
              if (swap) onSwapped?.();
            })
            .catch(reportAndRethrow(swap ? "Could not take the haulier off" : "Could not cancel the trip"))
        }
      />
    );
  }
  return null;
};

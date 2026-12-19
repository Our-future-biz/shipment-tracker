"use client";

import { useAuth } from "@/lib/auth/AuthContext";
import { cameFromLabel, consignmentCameFrom, recordIdOf } from "@/lib/cameFrom";

// A consignment's page offers the way back to where it was opened from (Managers, a job) beside
// Consignments. Noted by the app shell's CameFromTracker (lib/cameFrom).
export function useConsignmentCameFrom(consignmentId: string): { href: string; label: string } | null {
  const { user } = useAuth();
  const href = consignmentCameFrom.useHref(consignmentId);
  if (!href) return null;
  return { href, label: recordIdOf("shipments", href) ? "Shipment" : cameFromLabel(href, user) };
}

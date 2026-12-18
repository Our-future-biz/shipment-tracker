"use client";

import Link from "next/link";
import { isCustomerDelivery, tripHref, tripLabel } from "@/lib/tripSource";
import { PILL_CLASS } from "./Pill";

interface TripMarkerProps {
  x: { source?: unknown } | null | undefined;
  className?: string;
}

// "From trip LCZ…" next to data a Trucking trip filled (a transport leg, a pick-up row, the gate
// figures). A link to the trip when its id is known — it is changed
// there, not here.
export function TripMarker({ x, className = "" }: TripMarkerProps) {
  const label = tripLabel(x);
  if (!label) return null;
  const href = tripHref(x);
  const what = isCustomerDelivery(x) ? "consignment" : "trip";
  // In the shape of every pill (PILL_CLASS), in the app's indigo.
  const cls = `${PILL_CLASS} bg-indigo-100 text-indigo-700 ${className}`;
  return href ? (
    <Link href={href} className={`${cls} hover:underline`} title={`Planned in Trucking — open the ${what} to change it`}>
      {label}
    </Link>
  ) : (
    <span className={cls} title={`Planned in Trucking — change it on the ${what}`}>
      {label}
    </span>
  );
}

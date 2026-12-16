import { Badge } from "@/components/Badge";

// Dangerous cargo on the tally and stuffing screens (Owl Council 2, T8): the mark travels from the
// shipment to its gate record, and from there to every screen where the house is handled - with the
// UN numbers its cargo lines name.
export function DangerousMark({ house, className = "" }: { house: { dangerous?: boolean; unNumber?: string; dangerousGoods?: boolean | null }; className?: string }) {
  if (!(house.dangerous || house.dangerousGoods === true)) return null;
  const un = (house.unNumber ?? "").trim();
  return (
    <Badge tone="r" className={className} title={un ? `Dangerous goods: ${un}` : "Dangerous goods — no UN number named"}>
      DG{un ? ` · ${un}` : ""}
    </Badge>
  );
}

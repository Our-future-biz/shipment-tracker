import type { Metadata } from "next";
import { TARIFF_PAGES } from "../_lib/tariffPages";
import { ShippingLinesView } from "./_components/ShippingLinesView";

export const metadata: Metadata = { title: TARIFF_PAGES.shippingLines.label };

export default function ShippingLinesPage() {
  return <ShippingLinesView />;
}

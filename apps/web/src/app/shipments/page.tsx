import type { Metadata } from "next";
import { ShipmentsView } from "./_components/ShipmentsView";

export const metadata: Metadata = { title: "Shipments" };

export default function ShipmentsPage() {
  return <ShipmentsView />;
}

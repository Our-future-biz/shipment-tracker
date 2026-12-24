import type { Metadata } from "next";
import { ShippingLineView } from "../_components/ShippingLineView";

export const metadata: Metadata = { title: "Shipping line" };

export default async function ShippingLinePage({ params }: { params: Promise<{ customerId: string }> }) {
  return <ShippingLineView customerId={(await params).customerId} />;
}

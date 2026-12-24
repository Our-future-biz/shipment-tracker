import type { Metadata } from "next";
import { CollectionHaulierView } from "../_components/CollectionHaulierView";

export const metadata: Metadata = { title: "First / last mile haulier" };

export default async function CollectionHaulierPage({ params }: { params: Promise<{ customerId: string }> }) {
  return <CollectionHaulierView customerId={(await params).customerId} />;
}

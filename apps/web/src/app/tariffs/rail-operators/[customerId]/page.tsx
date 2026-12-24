import type { Metadata } from "next";
import { RailOperatorView } from "../_components/RailOperatorView";

export const metadata: Metadata = { title: "Rail operator" };

export default async function RailOperatorPage({ params }: { params: Promise<{ customerId: string }> }) {
  return <RailOperatorView customerId={(await params).customerId} />;
}

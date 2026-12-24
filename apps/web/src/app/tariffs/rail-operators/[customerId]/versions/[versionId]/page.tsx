import type { Metadata } from "next";
import { RailVersionView } from "../../../_components/RailVersionView";

export const metadata: Metadata = { title: "Rail tariff" };

export default async function RailTariffVersionPage({ params }: { params: Promise<{ customerId: string; versionId: string }> }) {
  const { customerId, versionId } = await params;
  return <RailVersionView customerId={customerId} versionId={versionId} />;
}

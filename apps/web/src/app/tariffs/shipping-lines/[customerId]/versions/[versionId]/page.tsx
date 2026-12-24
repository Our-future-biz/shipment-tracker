import type { Metadata } from "next";
import { OceanVersionView } from "../../../_components/OceanVersionView";

export const metadata: Metadata = { title: "Ocean tariff" };

export default async function OceanTariffVersionPage({ params }: { params: Promise<{ customerId: string; versionId: string }> }) {
  const { customerId, versionId } = await params;
  return <OceanVersionView customerId={customerId} versionId={versionId} />;
}

"use client";

import { useCustomer } from "@/hooks/useCustomers";
import { useCanSeeConcepts } from "@/lib/auth/AuthContext";
import { CustomerAttentionCard } from "../_components/CustomerAttentionCard";
import { CustomerCompanyAnalysisCard } from "../_components/CustomerCompanyAnalysisCard";
import { CustomerCreditSummaryCard } from "../_components/CustomerCreditSummaryCard";
import { CustomerCrmCard } from "../_components/CustomerCrmCard";
import { CustomerHaulierCard } from "../_components/CustomerHaulierCard";
import { CustomerMainContactCard } from "../_components/CustomerMainContactCard";
import { CustomerRecentShipmentsCard } from "../_components/CustomerRecentShipmentsCard";
import { CustomerRegistryCard } from "../_components/CustomerRegistryCard";
import { CustomerScreeningCard } from "../_components/CustomerScreeningCard";
import { CustomerSnapshotTiles } from "../_components/CustomerSnapshotTiles";
import { CustomerSupplierRatingHistoryCard } from "../_components/CustomerSupplierRatingHistoryCard";
import { CustomerSupplierTariffsCard } from "../_components/CustomerSupplierTariffsCard";
import { SupplierSnapshotTiles } from "../_components/SupplierSnapshotTiles";
import { hasSupplierRole } from "../../_lib/customerListViews";
import { isSupplierOnly } from "../../_lib/supplierStatus";

interface OverviewTabProps {
  customerId: string;
  onSelectTab: (key: string) => void;
}

// The customer at a glance. Main column, most urgent first: what needs attention, the current state in
// four figures, the latest shipments, then who the company is and its registry record. Side
// column: who to call, a haulier's Trucking status, the credit position, and the CRM record. The all-time totals stay in the header and every
// full list in its own tab; the cards here are summaries that lead there.
// A supplier only gets its own tiles and no customer cards (shipments as a customer, credit); a supplier,
// also one that is a customer too, gets its Trucking check, the tariffs we hold and its rating history.
export function OverviewTab({ customerId, onSelectTab }: OverviewTabProps) {
  const { customer } = useCustomer(customerId);
  const canSeeConcepts = useCanSeeConcepts();

  if (!customer) return null;
  const supplierOnly = isSupplierOnly(customer.roles);
  const supplier = hasSupplierRole(customer.roles);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
      <div className="space-y-5 min-w-0">
        <CustomerAttentionCard customerId={customerId} onSelectTab={onSelectTab} />
        {supplierOnly ? (
          <SupplierSnapshotTiles customer={customer} onSelectTab={onSelectTab} />
        ) : (
          <>
            <CustomerSnapshotTiles customerId={customerId} onSelectTab={onSelectTab} />
            <CustomerRecentShipmentsCard customerId={customerId} onSelectTab={onSelectTab} />
          </>
        )}
        {/* Keyed: a pending edit of one customer must not carry over to the next one opened. */}
        <CustomerCompanyAnalysisCard key={customer.id} customer={customer} />
        <CustomerRegistryCard customer={customer} />
      </div>

      <div className="space-y-5">
        <CustomerMainContactCard customerId={customerId} onSelectTab={onSelectTab} />
        {/* Who checked the company against the sanctions lists, when, and what they found (Owl Council 2, C9). */}
        <CustomerScreeningCard customer={customer} />
        {/* Only for a company we subcontract trucking to; its profile lives in Trucking. Shown to everyone (D3) until
            Trucking Concept's server answered only who sees the concepts (Owl Council 3, T1): to them, until the company switch. */}
        {customer.roles.includes("haulier") && canSeeConcepts && <CustomerHaulierCard customerId={customerId} />}
        {supplier && <CustomerSupplierTariffsCard customer={customer} />}
        {supplier && <CustomerSupplierRatingHistoryCard customerId={customerId} />}
        {!supplierOnly && <CustomerCreditSummaryCard customerId={customerId} onSelectTab={onSelectTab} />}
        {/* Keyed so an edit still being saved never carries over to another customer. */}
        <CustomerCrmCard key={customer.id} customer={customer} />
      </div>
    </div>
  );
}

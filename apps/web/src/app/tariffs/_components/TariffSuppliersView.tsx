"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Tooltip } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { btnPrimary } from "@/components/buttons";
import { LINK_CLASS } from "@/components/linkClass";
import { LoadFailed } from "@/components/LoadFailed";
import { AddCustomerModal } from "@/app/customers/_components/AddCustomerModal";
import { CUSTOMER_ROLE_LABELS } from "@/app/customers/_lib/constants";
import { useCustomers } from "@/hooks/useCustomers";
import { apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useCanManageTariffs } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { PAGE_TITLE } from "@/styles/ui";
import { notOfferedMark, type SupplierStanding } from "../_lib/railTariffs";
import { NotOfferedPill, muted } from "./TariffText";
import { SupplierRatingStars } from "@/app/customers/_components/SupplierRatingStars";
import { ratingRank } from "@/app/trucking/_lib/haulierRating";
import { SectionBackLink } from "@/components/SectionBackLink";

/** A supplier as a Tariffs section lists it: the Customer Database company and its tariffs at a glance. */
interface TariffSupplierRow extends SupplierStanding {
  customerId: string;
  companyName: string;
  ico: string;
  city: string;
  country: string;
  tariffCount: number;
  activeCount: number;
  draftCount: number;
  /** The last day its tariffs price without a gap, later versions counted; null when one never ends, or none prices today. */
  coveredUntil: string | null;
  /** From the Customer Database: 0–5 stars, null when not rated. */
  rating: number | null;
}

const byText = (a: string, b: string) => a.localeCompare(b, "cs");

// How far a supplier's tariffs reach, as its Customer Database page says it ("covered to"): no end
// when one never ends; nothing while none prices today.
const coveredText = (s: TariffSupplierRow) => (s.coveredUntil ? formatDate(s.coveredUntil) : s.activeCount ? "no end" : "");
// Soonest first, no end last; a supplier with nothing pricing today before them all.
const coveredKey = (s: TariffSupplierRow) => s.coveredUntil ?? (s.activeCount ? "9999" : "");

function supplierColumns<T extends TariffSupplierRow>(nameTitle: string, href: (customerId: string) => string, forColumns: AppGridColumn<T>[]): AppGridColumn<T>[] {
  return [
    {
      key: "company",
      title: nameTitle,
      // The mark too, so a search or a filter finds the marked ones.
      text: (s) => [s.companyName, notOfferedMark(s)].filter(Boolean).join(" · "),
      sorter: (a, b) => byText(a.companyName, b.companyName),
      render: (_, s) => (
        <span className="inline-flex items-center gap-2">
          <Link href={href(s.customerId)} onClick={(e) => e.stopPropagation()} className={`font-semibold ${LINK_CLASS}`}>
            {s.companyName}
          </Link>
          <NotOfferedPill supplier={s} />
        </span>
      ),
    },
    {
      key: "rating",
      title: "Rating",
      text: (s) => (s.rating === null ? "Not rated" : `${s.rating}/5`),
      // Best first on a descending sort: 5 down to 1, not rated, then 0.
      sorter: (a, b) => ratingRank(a.rating) - ratingRank(b.rating),
      // The first click puts the best first, as in the Customer Database (m26).
      sortDirections: ["descend", "ascend"],
      render: (_, s) => <SupplierRatingStars rating={s.rating} />,
    },
    { key: "ico", title: "IČO", text: (s) => s.ico, sorter: (a, b) => byText(a.ico, b.ico) },
    { key: "city", title: "City", text: (s) => s.city, sorter: (a, b) => byText(a.city, b.city) },
    { key: "country", title: "Country", text: (s) => s.country, sorter: (a, b) => byText(a.country, b.country) },
    { key: "tariffs", title: "Tariffs", text: (s) => String(s.tariffCount), sorter: (a, b) => a.tariffCount - b.tariffCount },
    ...forColumns,
    {
      key: "active",
      title: "Pricing today",
      // As shown, so a search or a filter for "none" finds them.
      text: (s) => (s.activeCount ? String(s.activeCount) : "none"),
      sorter: (a, b) => a.activeCount - b.activeCount,
      render: (_, s) => (s.activeCount ? s.activeCount : muted("none")),
    },
    {
      key: "until",
      title: "Covered to",
      text: (s) => coveredText(s) || "—",
      sorter: (a, b) => coveredKey(a).localeCompare(coveredKey(b)),
      render: (_, s) => (s.coveredUntil ? formatDate(s.coveredUntil) : muted(coveredText(s) || "—")),
    },
    {
      key: "drafts",
      title: "Drafts to check",
      text: (s) => String(s.draftCount),
      sorter: (a, b) => a.draftCount - b.draftCount,
      render: (_, s) => (s.draftCount ? <span className="font-semibold text-amber-600">{s.draftCount}</span> : muted("0")),
    },
  ];
}

/** A text column of what a section's suppliers' tariffs are for (ports, directions, freight). */
export function forColumn<T extends TariffSupplierRow>(key: string, title: string, text: (row: T) => string): AppGridColumn<T> {
  return { key, title, text: (row) => text(row) || "—", sorter: (a, b) => byText(text(a), text(b)), render: (_, row) => text(row) || muted("—") };
}

interface TariffSuppliersViewProps<T extends TariffSupplierRow> {
  title: string;
  /** The Customer Database role that makes a company a supplier of this section */
  role: interfaces.CustomerRole;
  /** The first column's title: "Rail operator" */
  nameTitle: string;
  /** The suppliers in the plural, as the empty list says it: "rail operators" */
  plural: string;
  /** The add button's label: "Add rail operator" */
  addLabel: string;
  searchPlaceholder: string;
  suppliers: T[];
  isLoading: boolean;
  error: unknown;
  href: (customerId: string) => string;
  /** The section's own columns, between the number of tariffs and what prices today */
  forColumns: AppGridColumn<T>[];
  /** Read again once a supplier was added here */
  queryKey: QueryKey;
  storageKey: string;
  exportFilePrefix: string;
  /** Shown between the title and the list */
  above?: ReactNode;
}

// A Tariffs section's suppliers: every Customer Database company with the section's role and its
// tariffs at a glance. A row opens the supplier, where its tariffs are uploaded and checked; a
// manager adds a supplier here.
export function TariffSuppliersView<T extends TariffSupplierRow>({
  title,
  role,
  nameTitle,
  plural,
  addLabel,
  searchPlaceholder,
  suppliers,
  isLoading,
  error,
  href,
  forColumns,
  queryKey,
  storageKey,
  exportFilePrefix,
  above,
}: TariffSuppliersViewProps<T>) {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const canManage = useCanManageTariffs();
  // Only the create calls: the dialog needs no customer list.
  const { createCustomer, createManualCustomer, isCreating } = useCustomers({}, { enabled: false });
  const [addOpen, setAddOpen] = useState(false);
  const roleLabel = CUSTOMER_ROLE_LABELS[role];

  const readAgain = () => void queryClient.invalidateQueries({ queryKey });

  const handleCreated = (customerId: string, customer: interfaces.CustomerItem) => {
    setAddOpen(false);
    readAgain();
    // The role was unticked in the dialog: the company has no page here.
    if (!customer.roles.includes(role)) {
      toast.info(`${customer.companyName} was added to the Customer Database without the ${roleLabel} role, so it is not listed here.`);
      return;
    }
    router.push(href(customerId));
  };

  const loadFailed = error ? <LoadFailed what={`the ${plural}`} error={apiErrorMessage(error)} onRetry={readAgain} /> : null;
  const emptyText =
    loadFailed ??
    (canManage
      ? `No ${plural} yet. Add one, or give a company the ${roleLabel} role in its Customer Database page.`
      : `No ${plural} yet. A manager adds them.`);

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-5 min-w-0">
        {/* Back to the Tariffs tiles, above the title. */}
        <div className="min-w-0">
          <SectionBackLink className="mb-1" />
          <h1 className={PAGE_TITLE}>{title}</h1>
        </div>
        {above}
        {/* Rows read before stay on screen when they can't be read again: said here, as the grid only shows it in place of rows. */}
        {loadFailed && suppliers.length > 0 && <Alert type="warning" showIcon message="This list may be out of date" description={loadFailed} />}
        <AppGrid<T>
          searchPlaceholder={searchPlaceholder}
          columns={supplierColumns(nameTitle, href, forColumns)}
          rows={suppliers}
          rowKey={(s) => s.customerId}
          loading={isLoading}
          onRowClick={(s) => router.push(href(s.customerId))}
          storageKey={storageKey}
          exportFilePrefix={exportFilePrefix}
          emptyText={emptyText}
          actions={
            canManage && (
              <Tooltip title={`Adds a company to the Customer Database with the ${roleLabel} role. A company already there gets the role in the CRM card of its Customer Database page.`}>
                <button type="button" onClick={() => setAddOpen(true)} className={btnPrimary}>
                  <PlusOutlined />
                  {addLabel}
                </button>
              </Tooltip>
            )
          }
        />
      </div>
      <AddCustomerModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onCreated={handleCreated}
        createCustomer={createCustomer}
        createManualCustomer={createManualCustomer}
        isCreating={isCreating}
        defaultRoles={[role]}
      />
    </div>
  );
}

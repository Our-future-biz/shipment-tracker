"use client";

import { useMemo } from "react";
import { useInvoiceProfile } from "@/hooks/useInvoiceProfile";
import { useCompanyDetails } from "@/hooks/useSalesPrefs";
import { quoteSender } from "./companyDetails";

// Who the company's quotes are from, for a quotation printed or previewed: the Sales Settings
// details, else the invoicing details (quoteSender). Reload reads again whichever could not be read.
export function useQuoteSender() {
  const company = useCompanyDetails();
  const { profile, isLoading, loadError, readAgain } = useInvoiceProfile();
  const failed = !!loadError;
  return useMemo(() => {
    const reload = async () => {
      // A read that fails again leaves the status "error": the screen says so, nothing to throw.
      await Promise.all([company.status === "error" ? company.reload() : null, failed ? readAgain().catch(() => null) : null]);
    };
    return { ...company, reload, ...quoteSender(company, { profile, isLoading, failed }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- readAgain is new on every render and always reads the same query
  }, [company, profile, isLoading, failed]);
}

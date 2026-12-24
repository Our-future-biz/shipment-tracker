"use client";

import { useState } from "react";
import { Select } from "antd";
import { ConfirmModal } from "@/components/ConfirmModal";
import { SectionCard } from "@/components/SectionCard";
import type { CustomerItem } from "@/hooks/useCustomers";
import type { interfaces } from "@/lib/api/client";
import { useToast } from "@/lib/toast";
import { CUSTOMER_LABELS, CUSTOMER_STATUSES, customerRoleOptions } from "../../_lib/constants";
import { tariffsLostWarning } from "../../_lib/supplierTariffs";
import { SUPPLIER_STATUS_OPTIONS, isSupplierOnly, supplierStatusValue } from "@/lib/supplierStatus";
import { CustomerInfoRow } from "./CustomerInfoRow";
import { EditableText } from "./EditableText";
import { SELECT_PROPS, SELECT_WRAPPER_CLASS } from "./inlineSelect";
import { useCustomerEdits } from "./useCustomerEdits";
import { isTariffRole, useSupplierTariffs } from "./useSupplierTariffs";
import { useCanManageCustomers } from "@/lib/auth/AuthContext";

const toOptions = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

const STATUS_OPTIONS = toOptions(CUSTOMER_STATUSES);
const ACCOUNT_TYPE_OPTIONS = toOptions(CUSTOMER_LABELS);

interface CustomerCrmCardProps {
  customer: CustomerItem;
}

// The CRM fields of a customer: roles (customer / haulier / rail operator / first / last mile haulier / shipping line), status, account type
// and website (currency and payment terms are on the Finance tab). Every change saves itself.
export function CustomerCrmCard({ customer }: CustomerCrmCardProps) {
  const { shown, save } = useCustomerEdits(customer);
  // The account type is a manager's decision; the server refuses anyone else.
  const canManage = useCanManageCustomers();
  const toast = useToast();

  const roleOptions = customerRoleOptions();
  const supplierOnly = isSupplierOnly(shown.roles);
  const tariffs = useSupplierTariffs(customer);
  // The roles picked without one that valid tariffs are kept under, until the user confirms; and the roles they were picked from.
  const [toConfirm, setToConfirm] = useState<{ picked: interfaces.CustomerRole[]; from: interfaces.CustomerRole[] } | null>(null);

  // What stops being offered when only `picked` stay; "" when nothing does. A role added a moment ago
  // (not on the loaded customer yet) is taken back without a word.
  const lostWith = (picked: interfaces.CustomerRole[]): string => {
    const removed = customer.roles.filter((role) => isTariffRole(role) && !picked.includes(role));
    if (!removed.length) return "";
    const lost = tariffs.summaries.filter((t) => removed.includes(t.role));
    return tariffsLostWarning(lost.flatMap((t) => t.validTariffs), lost.length === removed.length);
  };

  // A company always has at least one role, so the last one cannot be removed.
  const handleRolesChange = (picked: interfaces.CustomerRole[]) => {
    if (picked.length === 0) {
      toast.error("A company needs at least one role");
      return;
    }
    if (lostWith(picked)) setToConfirm({ picked, from: shown.roles });
    else save({ roles: picked });
  };

  const handleConfirmRoles = () => {
    if (!toConfirm) return;
    const { picked, from } = toConfirm;
    setToConfirm(null);
    // A colleague's role read in while the question was open is not on the list picked: it would go without a word.
    if (from.length !== shown.roles.length || from.some((role) => !shown.roles.includes(role))) toast.error("The roles changed meanwhile: check them and choose again");
    else save({ roles: picked });
  };

  return (
    <SectionCard title="CRM">
      <div>
        {/* Roles say who is a supplier (rail operator, first / last mile haulier, shipping line, and haulier using Trucking); a manager's decision, like the account type. */}
        <CustomerInfoRow label="Roles" narrow>
          <div className={SELECT_WRAPPER_CLASS}>
            <Select
              {...SELECT_PROPS}
              mode="multiple"
              aria-label="Roles"
              disabled={!canManage}
              title={canManage ? undefined : "Only a manager can change the roles"}
              value={shown.roles}
              options={roleOptions}
              onChange={handleRolesChange}
            />
          </div>
        </CustomerInfoRow>
        <CustomerInfoRow label="Status" narrow>
          <div className={SELECT_WRAPPER_CLASS}>
            {/* A supplier only is no prospect: it is in use or not (stored as Active / Inactive). */}
            <Select
              {...SELECT_PROPS}
              aria-label="Status"
              value={supplierOnly ? supplierStatusValue(shown.status) : shown.status}
              options={supplierOnly ? SUPPLIER_STATUS_OPTIONS : STATUS_OPTIONS}
              onChange={(value: interfaces.CustomerStatus) => save({ status: value })}
            />
          </div>
        </CustomerInfoRow>
        {/* A customer's account type (key account, target…): it says nothing of a supplier only. */}
        {!supplierOnly && (
          <CustomerInfoRow label="Account type" narrow>
            <div className={SELECT_WRAPPER_CLASS}>
              <Select
                {...SELECT_PROPS}
                aria-label="Account type"
                disabled={!canManage}
                title={canManage ? undefined : "Only a manager can change the account type"}
                value={shown.label}
                options={ACCOUNT_TYPE_OPTIONS}
                onChange={(value: interfaces.CustomerLabel) => save({ label: value })}
              />
            </div>
          </CustomerInfoRow>
        )}
      </div>

      <CustomerInfoRow label="Website" narrow>
        <EditableText
          value={shown.companyWebsite}
          onCommit={(value) => save({ companyWebsite: value })}
          placeholder="add…"
          label="Website"
        />
      </CustomerInfoRow>

      <ConfirmModal
        open={!!toConfirm}
        onClose={() => setToConfirm(null)}
        onConfirm={handleConfirmRoles}
        title="Remove the supplier role"
        description={`${toConfirm ? lostWith(toConfirm.picked) : ""} The tariffs stay on file and are offered again when the role is given back.`.trim()}
        confirmLabel="Remove role"
        danger
      />
    </SectionCard>
  );
}

"use client";

import { useMemo, useState } from "react";
import { Button, Dropdown, Tooltip } from "antd";
import { Table } from "@/components/Table";
import { DeleteOutlined, EditOutlined, EllipsisOutlined, FileTextOutlined, PlusOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { ConfirmModal } from "@/components/ConfirmModal";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { useCustomerAddresses } from "@/hooks/useCustomerAddresses";
import type { AddressItem } from "@/hooks/useCustomerAddresses";
import { useCustomer } from "@/hooks/useCustomers";
import { COUNTRIES, flagOf } from "@/lib/countries";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { canDeleteCustomerRecords } from "../../_lib/customerPermissions";
import { ADDRESS_TYPES } from "../../_lib/constants";
import { CustomerAddressDialog, addedTypesRequest } from "../_components/CustomerAddressDialog";
import type { CustomerAddressFormValues } from "../_components/CustomerAddressDialog";
import { CustomerCountChip } from "../_components/CustomerCountChip";
import { EMPTY_CELL, TABLE_PAGINATION } from "../../_lib/customerTable";
import { apiErrorMessage } from "@/lib/api";

const COUNTRY_NAME = new Map(COUNTRIES.map((country) => [country.code, country.name]));

// The seat first, then the others by their first type in the order of the type list, each in the order added.
const typeOrder = (address: AddressItem) => Math.min(...address.types.map((t) => ADDRESS_TYPES.indexOf(t)));

interface AddressDialogState {
  // Counts the openings; used as the dialog's React key (see where the dialog is rendered).
  key: number;
  open: boolean;
  // The address being edited; null when a new one is added.
  address: AddressItem | null;
}

// Where the customer is: its seat, where invoices go, where goods are picked up and delivered.
interface AddressesTabProps {
  customerId: string;
}

export function AddressesTab({ customerId }: AddressesTabProps) {
  const { addresses, isLoading, isError, createAddress, updateAddress, deleteAddress, makeBilling } = useCustomerAddresses(customerId);
  const registered = addresses.find((a) => a.types.includes("Registered"));
  const hasRegistered = !!registered;
  const hasBilling = addresses.some((a) => a.types.includes("Billing"));
  const { customer } = useCustomer(customerId);
  const toast = useToast();
  const canDelete = canDeleteCustomerRecords(useAuth().user);
  const [dialog, setDialog] = useState<AddressDialogState>({ key: 0, open: false, address: null });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AddressItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const rows = useMemo(() => [...addresses].sort((a, b) => typeOrder(a) - typeOrder(b)), [addresses]);

  const handleOpenDialog = (address: AddressItem | null) => setDialog((prev) => ({ key: prev.key + 1, open: true, address }));

  const handleCloseDialog = () => setDialog((prev) => ({ ...prev, open: false }));

  const handleSubmit = async (values: CustomerAddressFormValues) => {
    const { address } = dialog;
    setSaving(true);
    try {
      if (address) {
        // With what the dialog was opened with: a colleague's change since is not overwritten.
        const { types, label, street, city, postalCode, country } = address;
        await updateAddress({ id: address.id, params: { ...values, expected: { types, label, street, city, postalCode, country } } });
      }
      else await createAddress(values);
      toast.success(address ? "Address updated" : "Address added");
      handleCloseDialog();
    } catch (err) {
      // e.g. "already has a registered address", or a blank street.
      toast.error(`${address ? "Failed to update the address" : "Failed to add the address"}: ${apiErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  // "The Registered address" picked in Add Address: the chosen types are added to it, not a second copy made -
  // added by the server to the types it has then, not sent as the whole list this page read (review of system-23).
  const handleAddToRegistered = async (types: AddressItem["types"]) => {
    if (!registered) return;
    setSaving(true);
    try {
      await updateAddress({ id: registered.id, params: addedTypesRequest(types) });
      toast.success(`${types.join(", ")} added to the Registered address`);
      handleCloseDialog();
    } catch (err) {
      toast.error(`Failed to add to the Registered address: ${apiErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleMakeBilling = async (address: AddressItem) => {
    try {
      await makeBilling(address.id);
      toast.success("Invoices are addressed here now");
    } catch (err) {
      toast.error(`Failed to make it the billing address: ${apiErrorMessage(err)}`);
    }
  };

  const handleCloseDelete = () => setDeleteTarget(null);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAddress(deleteTarget.id);
      toast.success("Address deleted");
      setDeleteTarget(null);
    } catch (err) {
      toast.error(`Failed to delete the address: ${apiErrorMessage(err)}`);
    } finally {
      setDeleting(false);
    }
  };

  const columns: ColumnsType<AddressItem> = [
    {
      title: "Type",
      dataIndex: "types",
      width: 200,
      render: (types: string[]) => (
        <div className="flex flex-wrap gap-1">
          {types.map((t) =>
            // The billing address stands out: the customer's invoices are addressed to it, not to the seat.
            t === "Billing" ? (
              <Tooltip key={t} title="Invoices are addressed here">
                <span>
                  <Pill tone="indigo">{t}</Pill>
                </span>
              </Tooltip>
            ) : (
              <Pill key={t} tone="slate">
                {t}
              </Pill>
            ),
          )}
        </div>
      ),
    },
    { title: "Name", dataIndex: "label", render: (v: string) => (v ? <span className="font-semibold text-slate-900">{v}</span> : EMPTY_CELL) },
    { title: "Street", dataIndex: "street", render: (v: string) => v || EMPTY_CELL },
    { title: "City", dataIndex: "city", render: (v: string) => v || EMPTY_CELL },
    { title: "ZIP", dataIndex: "postalCode", render: (v: string) => v || EMPTY_CELL },
    {
      title: "Country",
      dataIndex: "country",
      render: (v: string) =>
        v ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden>{flagOf(v)}</span>
            {COUNTRY_NAME.get(v) ?? v}
          </span>
        ) : (
          EMPTY_CELL
        ),
    },
    {
      title: "",
      key: "actions",
      width: 56,
      render: (_: unknown, r) => (
        <div className="flex justify-end">
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            menu={{
              items: [
                { key: "edit", label: "Edit", icon: <EditOutlined />, onClick: () => handleOpenDialog(r) },
                // One billing address per customer: this moves it here from the one that has it.
                ...(r.types.includes("Billing")
                  ? []
                  : [{ key: "billing", label: "Use for invoices", icon: <FileTextOutlined />, onClick: () => void handleMakeBilling(r) }]),
                // Superadmins only (the API refuses everyone else). The Registered address is the
                // company's seat: it is corrected, not removed.
                ...(!canDelete || r.types.includes("Registered")
                  ? []
                  : [{ key: "delete", label: "Delete", icon: <DeleteOutlined />, danger: true, onClick: () => setDeleteTarget(r) }]),
              ],
            }}
          >
            <Button
              type="text"
              size="small"
              icon={<EllipsisOutlined className="!text-[20px]" />}
              aria-label={`Actions for the ${r.types.join(", ")} address`}
            />
          </Dropdown>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <SectionCard
        title="Addresses"
        bodyClassName="p-2"
        extra={
          <>
            <CustomerCountChip count={addresses.length} />
            <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => handleOpenDialog(null)}>
              Add Address
            </Button>
          </>
        }
      >
        <Table<AddressItem>
          size="small"
          rowKey="id"
          loading={isLoading}
          dataSource={rows}
          columns={columns}
          scroll={{ x: "max-content" }}
          pagination={TABLE_PAGINATION}
          locale={{ emptyText: isError ? "Could not load the addresses." : "No addresses yet" }}
        />
      </SectionCard>

      {/* A new key on every opening mounts the dialog with a fresh form. */}
      <CustomerAddressDialog
        key={dialog.key}
        open={dialog.open}
        address={dialog.address}
        defaultCountry={customer?.country || "CZ"}
        hasRegistered={hasRegistered}
        hasBilling={hasBilling}
        registered={registered}
        onAddToRegistered={(types) => void handleAddToRegistered(types)}
        saving={saving}
        onCancel={handleCloseDialog}
        onSubmit={handleSubmit}
      />

      <ConfirmModal
        open={!!deleteTarget}
        onClose={handleCloseDelete}
        onConfirm={handleDelete}
        title="Delete address"
        description={`Delete the ${deleteTarget?.types.join(", ") ?? ""} address${deleteTarget?.label ? ` “${deleteTarget.label}”` : ""}? This cannot be undone: to have it again, add it again.`}
        confirmLabel="Delete"
        danger
        loading={deleting}
      />
    </div>
  );
}

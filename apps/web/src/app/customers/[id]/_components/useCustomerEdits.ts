"use client";

import { useState } from "react";
import { useCustomer } from "@/hooks/useCustomers";
import type { CustomerItem } from "@/hooks/useCustomers";
import type { controllers } from "@/lib/api/client";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { savesInTurn } from "@/lib/savesInTurn";

export type CustomerPatch = Omit<controllers.CustomerUpdateRequest, "id">;

interface PendingEdit {
  patch: CustomerPatch;
  // updatedAt of the row this save produced; null while the save is still on its way.
  savedAt: string | null;
}

// Saves fields of a customer as they are edited, and shows the user's choice at once: the server value only arrives
// after the save and the refetch that follows it, and the field would jump back to the old value in between. Every
// save is tracked on its own, so saves that overlap cannot hide or cancel one another. An edit stops applying by
// itself once the loaded row is at least as new as the row its save produced (both are ISO timestamps from the
// API, which compare correctly as text).
export function useCustomerEdits(customer: CustomerItem) {
  const toast = useToast();
  const { updateCustomer } = useCustomer(customer.id);
  const [edits, setEdits] = useState<PendingEdit[]>([]);
  const [rolesInTurn] = useState(() => savesInTurn<CustomerItem["roles"]>());

  // A change of the roles goes with the roles it was made to: a colleague's change since is not overwritten.
  const send = (patch: CustomerPatch) =>
    patch.roles
      ? rolesInTurn(customer.roles, (expectedRoles) => updateCustomer({ ...patch, expectedRoles }), (saved) => saved.customer.roles)
      : updateCustomer(patch);

  const isPending = (edit: PendingEdit) => edit.savedAt === null || customer.updatedAt < edit.savedAt;
  const shown: CustomerItem = edits.filter(isPending).reduce((row, edit) => ({ ...row, ...edit.patch }) as CustomerItem, customer);

  const save = (patch: CustomerPatch) => {
    const edit: PendingEdit = { patch, savedAt: null };
    // Edits the loaded row has caught up with are dropped here, so the list never grows.
    setEdits((current) => [...current.filter(isPending), edit]);
    send(patch).then(
      (saved) => setEdits((current) => current.map((e) => (e === edit ? { ...edit, savedAt: saved.customer.updatedAt } : e))),
      (err: unknown) => {
        setEdits((current) => current.filter((e) => e !== edit));
        // e.g. a field only a manager may change: the server's reason is shown.
        toast.error(`Failed to save: ${apiErrorMessage(err)}`);
      },
    );
  };

  return { shown, save };
}

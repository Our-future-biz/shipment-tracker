import { api } from "encore.dev/api";
import type { MatchesRegexp, MaxLen, MinLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { customerAddressService } from "../services/customerAddress.service";
import type { AddressItem, AddressShown, AddressType } from "../interfaces/interfaces";

interface AddressUpdateRequest {
  id: string;
  /** What the address is used for; at least one */
  types?: AddressType[] & MinLen<1> & MaxLen<6>;
  /**
   * Instead of types: the types to add to the ones the address has when the change is made, which a
   * change made meanwhile keeps (Add Address as the Registered address)
   */
  addTypes?: AddressType[] & MinLen<1> & MaxLen<6>;
  label?: string & MaxLen<100>;
  street?: string & MinLen<1> & MaxLen<200>;
  city?: string & MinLen<1> & MaxLen<200>;
  postalCode?: string & MinLen<1> & MaxLen<20>;
  /** ISO 3166-1 alpha-2 */
  country?: string & MatchesRegexp<"^[A-Za-z]{2}$">;
  /** The address as the dialog showed it: changed by someone else since, the edit is refused (aborted) */
  expected?: AddressShown;
}

interface AddressUpdateResponse {
  address: AddressItem;
}

export const addressUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/customer-addresses/:id" },
  async ({ id, expected, ...input }: AddressUpdateRequest): Promise<AddressUpdateResponse> => {
    return { address: await customerAddressService.update(id, getAuthData()!.companyID, input, getAuthData()!.role, expected) };
  },
);

import { addDays } from "../../../lib/businessDate";

// The haulier's link to a transport order (its secret: lib/oneTimeToken). Pure helpers.

/** Days after the planned pick-up the link stays valid (the haulier uploads the POD through it). */
export const LINK_DAYS_AFTER_PICKUP = 30;

export { hashToken, looksLikeToken, newToken, tokenMatches } from "../../../lib/oneTimeToken";

/** The end of the 30th day after the planned pick-up (Prague evening, safely past midnight UTC). */
export const linkExpiry = (plannedPickupDate: string): Date => new Date(`${addDays(plannedPickupDate, LINK_DAYS_AFTER_PICKUP)}T22:59:59Z`);

/** Where the haulier's page lives in the web app. */
export const haulierLinkUrl = (appUrl: string, token: string) => `${appUrl.replace(/\/+$/, "")}/haulier/order/${token}`;

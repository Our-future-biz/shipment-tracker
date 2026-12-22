/** Payment terms that are prepayment, as they are typed on a customer ("Prepayment", "100% prepay before loading"). */
export const isPrepaymentTerms = (paymentTerms: string | null | undefined): boolean => /prepay/i.test(paymentTerms ?? "");

// A ČNB rate per 1 unit. ČNB gives three decimals per 1, 100 or 1,000 units, so six decimals hold
// every rate whole, and the tail that dividing by 100 leaves (0.14153000000000002) is dropped (SA30-2208).
export const fmtRate = (rate: number) => rate.toLocaleString("en-US", { maximumFractionDigits: 6 });

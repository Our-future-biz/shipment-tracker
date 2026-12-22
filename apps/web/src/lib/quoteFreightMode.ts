// How a quote's freight mode reads on screen: Air, Rail and Road are saved short but shown as
// Shipments name them. The search of the quotes finds them by this name too (the API's searchedText,
// apps/api/services/quotes/repositories/salesQuote.repository.ts).
const LABELS: Record<string, string> = { Air: "Air Freight", Rail: "Rail Freight", Road: "Road Freight" };

export const serviceTypeLabel = (serviceType: string) => LABELS[serviceType] ?? serviceType;

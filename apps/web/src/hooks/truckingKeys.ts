// Query keys of the Trucking screens, in one place: every hook and every invalidation uses these
// factories, so a list can't be refreshed under a key nobody reads (or missed under one that is).

export const truckingKeys = {
  all: ["trucking"] as const,
  /** The setup checklist (Owl Council 3, step 8): read from the hauliers, the price lists, the settings and the fuel index. */
  goChecklist: () => [...truckingKeys.all, "go-checklist"] as const,
  /** The bell, worked out live from the trips' orders and the customers' price lists. */
  bell: () => [...truckingKeys.all, "bell"] as const,
  /** The signed-in user's mobile printed on the transport orders. */
  myContact: () => [...truckingKeys.all, "me", "contact"] as const,
  settings: () => [...truckingKeys.all, "settings"] as const,
  hauliers: () => [...truckingKeys.all, "hauliers"] as const,
  haulierList: () => [...truckingKeys.hauliers(), "list"] as const,
  haulier: (customerId: string) => [...truckingKeys.hauliers(), "one", customerId] as const,
  haulierOpenWork: (customerId: string) => [...truckingKeys.hauliers(), "open-work", customerId] as const,
  portalUsers: (customerId: string) => [...truckingKeys.hauliers(), "portal-users", customerId] as const,
  tariffs: () => [...truckingKeys.all, "tariffs"] as const,
  tariffList: () => [...truckingKeys.tariffs(), "list"] as const,
  tariff: (id: string) => [...truckingKeys.tariffs(), "one", id] as const,
  tariffVersion: (versionId: string) => [...truckingKeys.tariffs(), "version", versionId] as const,
  tariffVersionDiff: (versionId: string, againstVersionId: string) => [...truckingKeys.tariffs(), "diff", versionId, againstVersionId] as const,
  fuelIndex: () => [...truckingKeys.all, "fuel-index"] as const,
  /** A rating of one request; `round` makes each opening of a price dialog rate afresh. */
  rate: (req: unknown, round: number) => [...truckingKeys.all, "rate", req, round] as const,
  consignments: () => [...truckingKeys.all, "consignments"] as const,
  consignmentList: (filters: Record<string, string | undefined>) => [...truckingKeys.consignments(), "list", filters] as const,
  /** Trucking → Managers: under the consignments, so every write that moves those reads it again. */
  managersCockpit: (scope: string | null, signal: string | null, person: string | null, customer: string | null) => [...truckingKeys.consignments(), "managers-cockpit", scope, signal, person, customer] as const,
  /** Its result line. */
  managersResult: () => [...truckingKeys.consignments(), "managers-result"] as const,
  /** Its Team tab: a hand-over reads it again too (useShipmentManagerActions). */
  managersTeam: () => [...truckingKeys.consignments(), "managers-team"] as const,
  /** Its Approvals tab and the tab's badge: every write that moves a consignment, a trip or an invoice reads it again. */
  managersApprovals: () => [...truckingKeys.consignments(), "managers-approvals"] as const,
  /**
   * The same read for the bell, which is on every page: apart from every other Trucking key, so no write reads it again
   * at once. A write leaves it stale (truckingRefresh's markApprovalsBellStale) and the open Approvals tab fills it.
   */
  managersApprovalsBell: () => ["trucking-approvals-bell"] as const,
  /** The rows behind its audit line: of a figure or all of them, of the last days or a period. */
  managersAudit: (key: string | null, from = "", to = "") => [...truckingKeys.consignments(), "managers-audit", key, from, to] as const,
  /** Its Hauliers and prices tab: the hauliers, tariffs and the fuel index read it again as well. The signal left out: every one of them. */
  managersHauliers: (signal?: string | null) => [...truckingKeys.consignments(), "managers-hauliers", ...(signal === undefined ? [] : [signal])] as const,
  /** Its Money tab: the trips' prices, the exceptions and the invoices move it, and all their writes read the consignments again. */
  managersMoney: (signal?: string | null) => [...truckingKeys.consignments(), "managers-money", ...(signal === undefined ? [] : [signal])] as const,
  /** The URGENT figures beside its Money and Hauliers and prices tabs: moved by what moves those tabs. */
  managersBadges: () => [...truckingKeys.consignments(), "managers-badges"] as const,
  approvalNote: (queue: string, id: string) => [...truckingKeys.consignments(), "approval-note", queue, id] as const,
  consignment: (id: string) => [...truckingKeys.consignments(), "one", id] as const,
  consignmentDocuments: (id: string) => [...truckingKeys.consignments(), "documents", id] as const,
  trips: () => [...truckingKeys.all, "trips"] as const,
  tripList: (filters: Record<string, string | undefined>) => [...truckingKeys.trips(), "list", filters] as const,
  trip: (id: string) => [...truckingKeys.trips(), "one", id] as const,
  planning: () => [...truckingKeys.all, "planning"] as const,
  planningBoard: (date: string, kind: string) => [...truckingKeys.planning(), date, kind] as const,
  avizaceTemplate: (consignmentId: string) => [...truckingKeys.consignments(), "avizace-template", consignmentId] as const,
  haulierInvoices: () => [...truckingKeys.all, "haulier-invoices"] as const,
  haulierInvoiceList: (filters: Record<string, string | undefined>) => [...truckingKeys.haulierInvoices(), "list", filters] as const,
  haulierInvoice: (id: string) => [...truckingKeys.haulierInvoices(), "one", id] as const,
  haulierInvoiceCandidates: (haulierCustomerId: string) => [...truckingKeys.haulierInvoices(), "candidates", haulierCustomerId] as const,
  /** The exports to Pohoda made, and the approved documents in none yet: under the invoices, which an export marks. */
  pohodaExports: () => [...truckingKeys.haulierInvoices(), "pohoda-exports"] as const,
  pohodaNotExported: () => [...truckingKeys.haulierInvoices(), "pohoda-not-exported"] as const,
  internal: () => [...truckingKeys.all, "internal"] as const,
  internalMonths: () => [...truckingKeys.internal(), "months"] as const,
  internalCharges: (month: string) => [...truckingKeys.internal(), "charges", month] as const,
  reports: () => [...truckingKeys.all, "reports"] as const,
  report: (from: string, to: string) => [...truckingKeys.reports(), from, to] as const,
  publicOrder: (token: string) => ["haulier-order", token] as const,
  // The haulier portal's own data, apart from the app's (it is dropped whole at sign-in and logout).
  portal: () => ["haulier-portal"] as const,
  portalMe: () => [...truckingKeys.portal(), "me"] as const,
  portalOrders: (view: string) => [...truckingKeys.portal(), "orders", view] as const,
  portalOrder: (id: string) => [...truckingKeys.portal(), "order", id] as const,
};

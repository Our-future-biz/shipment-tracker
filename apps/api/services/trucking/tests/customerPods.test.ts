import { describe, expect, it } from "vitest";
import { customerPodsOf, podsOfferedToCustomers } from "../lib/customerPods";

// Which PODs a customer may download from the job's tracking link (Owl Council 3, S5).
const at = new Date("2026-11-09T10:00:00Z");
const c = (over = {}) => ({ id: "c1", ref: "TCZ1", cancelledAt: null, podReceivedAt: at, podCheckedAt: at, deliveredAt: at, ...over });
const pod = (over = {}) => ({ consignmentId: "c1", sha256: "aaa", fileName: "pod.pdf", ...over });

describe("the PODs a customer gets", () => {
  it("a POD stamped and checked by our team, on file now", () => {
    expect(customerPodsOf([c()], [pod()])).toEqual([{ sha256: "aaa", fileName: "pod.pdf", consignmentRef: "TCZ1", deliveredAt: "2026-11-09T10:00:00.000Z" }]);
    expect(customerPodsOf([c({ deliveredAt: null })], [pod()])[0]!.deliveredAt).toBeNull();
  });

  it("not a haulier's POD our team has not checked, a voided POD, a cancelled consignment's, or one with no file", () => {
    expect(customerPodsOf([c({ podCheckedAt: null })], [pod()])).toEqual([]);
    expect(customerPodsOf([c({ podReceivedAt: null, podCheckedAt: null })], [pod()])).toEqual([]);
    expect(customerPodsOf([c({ cancelledAt: at })], [pod()])).toEqual([]);
    expect(customerPodsOf([c()], [])).toEqual([]);
  });

  it("each consignment of the job its own", () => {
    const out = customerPodsOf([c(), c({ id: "c2", ref: "TCZ2" })], [pod(), pod({ consignmentId: "c2", sha256: "bbb", fileName: "pod2.pdf" })]);
    expect(out.map((p) => [p.consignmentRef, p.sha256])).toEqual([["TCZ1", "aaa"], ["TCZ2", "bbb"]]);
  });
});

// Test Council X-05: the customer's tracking page offered every checked POD without asking Trucking's switch.
describe("whether a company's PODs reach its customers' tracking links", () => {
  it("only once the company works in Trucking, or did: a prototype's records never reach a customer", () => {
    expect(podsOfferedToCustomers({ open: true, everOn: true })).toBe(true);
    // Switched Off again (a pause): a delivered job keeps its POD on the link.
    expect(podsOfferedToCustomers({ open: false, everOn: true })).toBe(true);
    // On, its cut-over day still to come: the rehearsal's real deliveries count.
    expect(podsOfferedToCustomers({ open: false, everOn: true })).toBe(true);
    // Never switched On: only what was tried in the prototype.
    expect(podsOfferedToCustomers({ open: false, everOn: false })).toBe(false);
    expect(podsOfferedToCustomers({ open: false })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { clearanceLine, dutyVatLine } from "./dutyVat";

const answers = (over: Record<string, string>) => ({ procedure: "free_circulation", dutyPaidBy: "us", ...over }) as never;

describe("the Customs tab's Clearance line", () => {
  it("says the customer's own broker clears the goods, or which other procedure was asked for", () => {
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({ procedure: "own_broker", otherProcedure: "Celní s.r.o." }) })).toBe("By the customer's own broker: Celní s.r.o. - not by us (Import Instructions)");
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({ procedure: "own_broker", otherProcedure: "" }) })).toBe("By the customer's own broker - not by us (Import Instructions)");
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({ procedure: "other", otherProcedure: "Customs warehousing" }) })).toBe("Another procedure: Customs warehousing (Import Instructions)");
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({ procedure: "other" }) })).toBe("Another procedure, not named (Import Instructions)");
  });

  it("is not shown for the procedures the job's field knows, nor before the form is approved", () => {
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({}) })).toBeNull();
    expect(clearanceLine({ status: "approved", approvedAnswers: answers({ procedure: "t1" }) })).toBeNull();
    expect(clearanceLine({ status: "submitted", approvedAnswers: null })).toBeNull();
    expect(clearanceLine(null)).toBeNull();
  });
});

describe("the Customs tab's Duty and VAT line (R3)", () => {
  it("says we pay them and invoice the customer, from the approved Import Instructions", () => {
    expect(dutyVatLine({ status: "approved", approvedAnswers: answers({}) })).toBe("Paid by us - invoice them to the customer (Import Instructions)");
    expect(dutyVatLine({ status: "approved", approvedAnswers: answers({ dutyPaidBy: "own_account" }) })).toBe("From the customer's own account (Import Instructions)");
  });

  it("is not shown before the form is approved, under another procedure, or for a form sent before the question", () => {
    expect(dutyVatLine({ status: "submitted", approvedAnswers: null })).toBeNull();
    expect(dutyVatLine({ status: "approved", approvedAnswers: answers({ procedure: "t1" }) })).toBeNull();
    expect(dutyVatLine({ status: "approved", approvedAnswers: answers({ dutyPaidBy: "" }) })).toBeNull();
    expect(dutyVatLine(null)).toBeNull();
  });
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaperFile } from "@/hooks/usePreAlertPapers";

const master = vi.hoisted(() => ({ shipments: [] as object[], isLoading: false, error: null as string | null }));
vi.mock("@/hooks/useMasterJobs", async (real) => ({ ...(await real<object>()), useMasterJob: () => master }));
import { PreAlertPapers } from "./PreAlertPapers";

const paper = (index: number, over: object = {}) => ({ index, documentType: "Invoice", number: `INV${index}`, seller: "ACME", buyer: "Kovo", houseBol: "", afterHouseBol: "", sourceFileName: "a.pdf", pages: [index + 2], ...over });
const file: PaperFile = { file: { fileName: "Invoice.pdf", fileType: "application/pdf", fileSize: 3, fileBase64: "YWJj", sourceFileName: "a.pdf", pages: [2] } };
const shown = (papers: ReturnType<typeof paper>[], files: PaperFile[] | undefined) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(PreAlertPapers, { papers, files, onRetry: () => {}, retrying: false, masterJobId: "m1" })));

describe("a pre-alert's invoices and packing lists at the end of the reading", () => {
  beforeEach(() => Object.assign(master, { error: null, shipments: [{ id: "s1", jobNumber: "CZLCL1", status: "Booked", houseBolNumber: "H1", shipper: "ACME Ltd", consignee: "Kovo a.s." }] }));

  it("each have the shipment suggested and why, and nothing is saved by itself", () => {
    const html = shown([paper(0), paper(1, { seller: "", buyer: "" })], [file, file]);
    expect(html).toContain("Suggested: Shipper and consignee fit");
    expect(html).toContain("Save 1 to its shipment");
    expect(html).toContain("Nothing on it says whose it is");
    expect(html).toContain("1 without a shipment is not saved");
  });

  it("say when their pages or the shipments could not be read", () => {
    const failed = shown([paper(0)], [{ error: "This reading has expired" }]);
    expect(failed).toContain("This reading has expired");
    expect(failed).toContain("Try again");
    master.error = "no connection";
    expect(shown([paper(0)], [file])).toContain("no connection");
  });
});

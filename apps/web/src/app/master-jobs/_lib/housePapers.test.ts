import { expect, it } from "vitest";
import type { MasterJobHousePapers } from "@/hooks/useHousePapers";
import { paperCell, papersReceived } from "./housePapers";

const paper = (state: MasterJobHousePapers["bill"]["state"]) => ({ state, fileNames: state === "missing" || state === "not_needed" ? [] : ["a.pdf"] });

it("a paper's cell says how it stands, with its files on hover", () => {
  expect(paperCell(paper("received"), "MBL")).toEqual({ text: "Received", tone: "green", title: "a.pdf" });
  expect(paperCell(paper("missing"), "MBL")).toMatchObject({ text: "Missing", tone: "amber" });
  expect(paperCell(paper("declined"), "MBL")).toMatchObject({ text: "Declined", tone: "red" });
  expect(paperCell(paper("master"), "MAWB").text).toBe("Under the MAWB");
  expect([paperCell(paper("not_needed"), "MBL").text, paperCell(undefined, "MBL").text]).toEqual(["", ""]);
});

it("counts those received among the shipments that need the paper", () => {
  const houses = (["received", "master", "declined", "missing", "not_needed"] as const).map((s, i) => ({ shipmentId: `${i}`, bill: paper(s), invoice: paper("received"), packingList: paper("not_needed"), customs: paper("missing") }));
  expect(papersReceived(houses, "bill")).toEqual({ text: "2 of 4", complete: false });
  expect(papersReceived(houses, "invoice")).toEqual({ text: "5 of 5", complete: true });
  expect(papersReceived(houses, "packingList").text).toBe("");
});

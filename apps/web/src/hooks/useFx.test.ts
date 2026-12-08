import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ratesReadState } from "./useFx";

describe("ratesReadState", () => {
  it("waits for the first read", () => {
    expect(ratesReadState({ data: undefined, isLoading: true, errorUpdateCount: 0 })).toEqual({ isLoading: true, isError: false });
  });

  it("stays failed while a failed read is asked again", async () => {
    const client = new QueryClient();
    let answer = () => Promise.reject(new Error("down"));
    const options = { queryKey: ["rates"], queryFn: () => answer(), retry: false };

    const first = new QueryObserver(client, options);
    const stopFirst = first.subscribe(() => {});
    await new Promise((done) => setTimeout(done, 0));
    expect(ratesReadState(first.getCurrentResult())).toEqual({ isLoading: false, isError: true });

    // Another part of the page starts using the rates: the library reads them again.
    answer = () => new Promise<never>(() => {});
    const stopSecond = new QueryObserver(client, options).subscribe(() => {});
    expect(first.getCurrentResult().isLoading).toBe(true);
    expect(ratesReadState(first.getCurrentResult())).toEqual({ isLoading: false, isError: true });

    stopFirst();
    stopSecond();
    client.clear();
  });

  it("is neither once rates are there, whatever failed before", () => {
    expect(ratesReadState({ data: {}, isLoading: false, errorUpdateCount: 2 })).toEqual({ isLoading: false, isError: false });
  });
});

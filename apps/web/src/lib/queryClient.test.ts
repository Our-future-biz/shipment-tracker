import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onlineManager, QueryObserver } from "@tanstack/react-query";
import { createQueryClient } from "./queryClient";

const KEY = ["shipment-history", "s1"];

describe("reads with the network off", () => {
  // Mounted, as QueryClientProvider does: only then does the client hear that the network is back.
  const start = () => {
    const client = createQueryClient();
    client.mount();
    return client;
  };
  let client: ReturnType<typeof start>;
  // The network: off, a request fails at once.
  const read = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new Error("no network");
    return "history";
  });
  // A screen showing the read; its options are given anew with every answer, as a render does.
  const show = (options: { refetchInterval?: number } = {}) => {
    const asked = { queryKey: KEY, queryFn: read, ...options };
    const observer = new QueryObserver<string>(client, asked);
    observer.subscribe(() => observer.setOptions(asked));
    return observer;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    read.mockClear();
    client = start();
  });
  afterEach(() => {
    onlineManager.setOnline(true);
    client.unmount();
    client.clear();
    vi.useRealTimers();
  });

  it("fail with their error instead of waiting unseen, and are read again once it is back", async () => {
    onlineManager.setOnline(false);
    const screen = show();
    expect(screen.getCurrentResult()).toMatchObject({ status: "pending", fetchStatus: "fetching" });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(screen.getCurrentResult()).toMatchObject({ status: "error", fetchStatus: "idle" });
    // One retry, as with the network on.
    expect(read).toHaveBeenCalledTimes(2);

    onlineManager.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getCurrentResult()).toMatchObject({ status: "success", data: "history" });
  });

  it("keep the data already here, with no error, when it is read again - by a timer or by hand", async () => {
    const screen = show({ refetchInterval: 10_000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getCurrentResult()).toMatchObject({ status: "success", data: "history" });

    onlineManager.setOnline(false);
    await vi.advanceTimersByTimeAsync(30_000);
    void client.invalidateQueries({ queryKey: KEY });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(screen.getCurrentResult()).toMatchObject({ status: "success", data: "history", isError: false });
    expect(read).toHaveBeenCalledTimes(1);

    // Refreshed once the network is back.
    onlineManager.setOnline(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("follow the networkMode a read asks for itself", () => {
    expect(client.defaultQueryOptions({ queryKey: KEY, networkMode: "offlineFirst" }).networkMode).toBe("offlineFirst");
  });
});

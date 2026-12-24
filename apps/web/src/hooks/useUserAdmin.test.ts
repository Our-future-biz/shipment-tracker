import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { readUserListsAgain } from "./useUserAdmin";
import { BRANCHES_KEY, DEPARTMENTS_KEY } from "./useOrgUnits";
import { usersKey } from "./useUsers";

vi.mock("@/lib/api", () => ({ api: {} }));

const KEY = ["company-users"];

describe("readUserListsAgain", () => {
  const withLists = () => {
    const queryClient = new QueryClient();
    for (const key of [KEY, usersKey, DEPARTMENTS_KEY, BRANCHES_KEY]) queryClient.setQueryData(key, {});
    const outOfDate = () => [KEY, usersKey, DEPARTMENTS_KEY, BRANCHES_KEY].map((key) => queryClient.getQueryState(key)?.isInvalidated);
    return { queryClient, outOfDate };
  };

  it("marks the admin list, the list the pickers read, and the departments and branches out of date after a save", async () => {
    const { queryClient, outOfDate } = withLists();
    await readUserListsAgain(queryClient, KEY).onSettled({}, null);
    expect(outOfDate()).toEqual([true, true, true, true]);
  });

  it("does so after a refused save too, without holding the reason up", () => {
    const { queryClient, outOfDate } = withLists();
    expect(readUserListsAgain(queryClient, KEY).onSettled(undefined, new Error("refused"))).toBeUndefined();
    expect(outOfDate()).toEqual([true, true, true, true]);
  });

  it("closes the dialog when only another list does not answer, and in five seconds when its own does not", async () => {
    vi.useFakeTimers();
    try {
      const never = new Promise<void>(() => {});
      const read = (stuck: readonly unknown[]) => {
        const done = vi.fn();
        const qc = { invalidateQueries: (f?: { queryKey?: readonly unknown[] }) => (f?.queryKey === stuck ? never : Promise.resolve()) };
        void Promise.resolve(readUserListsAgain(qc as never, KEY).onSettled({}, null)).then(done);
        return done;
      };
      const other = read(DEPARTMENTS_KEY);
      await vi.advanceTimersByTimeAsync(0);
      expect(other).toHaveBeenCalled();
      const own = read(KEY);
      await vi.advanceTimersByTimeAsync(4900);
      expect(own).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(own).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

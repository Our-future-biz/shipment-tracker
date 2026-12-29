import { describe, expect, it, vi } from "vitest";
import { chatFileIds } from "./chatFiles";

describe("chatFileIds", () => {
  const [a, b] = [new File(["a"], "a.pdf"), new File(["b"], "b.pdf")];
  const uploads = () => {
    let n = 0;
    return vi.fn(async () => `id${++n}`);
  };

  it("uploads each file once, also when the message is sent again", async () => {
    const [uploaded, upload, stillThere] = [new Map<File, string>(), uploads(), vi.fn(async () => ["id1", "id2"])];
    expect(await chatFileIds([a, b], uploaded, upload, stillThere)).toEqual(["id1", "id2"]);
    expect(stillThere).not.toHaveBeenCalled();
    expect(await chatFileIds([a, b], uploaded, upload, stillThere)).toEqual(["id1", "id2"]);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("keeps the files uploaded before one that failed", async () => {
    const uploaded = new Map<File, string>();
    const upload = vi.fn().mockResolvedValueOnce("id1").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce("id2");
    await expect(chatFileIds([a, b], uploaded, upload, async () => [])).rejects.toThrow("offline");
    expect(await chatFileIds([a, b], uploaded, upload, async () => ["id1"])).toEqual(["id1", "id2"]);
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it("uploads anew a file deleted from Documents in between", async () => {
    const upload = uploads();
    expect(await chatFileIds([a], new Map([[a, "gone"]]), upload, async () => [])).toEqual(["id1"]);
  });
});
